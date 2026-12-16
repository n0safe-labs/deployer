/**
 * Preview Provisioning Service
 *
 * Makes preview deployments actually reachable. Called by the GitHub webhook
 * dispatch after a preview lifecycle decision:
 *
 *  1. Resolve the preview host from the service's PRIMARY domain mapping
 *     (e.g. `pr-123.example.com` where `example.com` is a provider-owned org
 *     domain). Fully data-driven — no `.local` placeholder, no env vars.
 *  2. Record the preview in `preview_environments` when a matching deployment
 *     exists (the FK requires a deploymentId), in state `provisioning`.
 *  3. Create the DNS record (CNAME → tunnel hostname, or A → public IP) when a
 *     DNS provider account covers the host's zone.
 *  4. Add a temporary Traefik route for the preview host (stable mappings
 *     untouched).
 *
 * DEPLOY-107: the webhook QUEUES this work (bounded concurrency) instead of
 * detaching an unobserved fiber, and each step is retried a bounded number of
 * times. Whatever happens, the row settles to `ready` or `failed` with the
 * reason, which is what the preview list reads.
 *
 * Cleanup deactivates the route, removes the DNS record, and marks the row
 * inactive.
 */
import { isIP } from 'node:net'

import { Context, Effect, Option, Schedule, Semaphore } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    applyPreviewUrlPattern,
    previewPolicyProblems,
    type PreviewPolicy,
} from '@deployer/runtime-contracts'
import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import { FleetDb } from '@/core/database/fleet-db'
import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'
import { bindPreviewProtectionRoute } from '@/modules/previews/preview-protection.adapter'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from '@/modules/providers/dns/cloudflare/services/cloudflare-dns-provider/cloudflare-dns-provider.service'
import type {
    DnsProviderAccountRef,
    DnsProviderRecord,
} from '@/shared/dns/dns-provider.interface'

import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
    type PreviewPolicyLike,
    type PreviewProvisioningStatus,
    type ProjectPreviewRow,
} from '../../repositories/preview-environment.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'

export type PreviewProvisionInput = {
    serviceId: string
    previewName: string
    branchName?: string | null
    prNumber?: number | null
    commitSha?: string | null
    pullRequestUrl?: string | null
    trigger?: 'merge' | 'close' | 'ttl_expired'
    reason?: string
    deliveryId: string
    /** PROJ-164: the preview RUN the PR deployed, recorded so teardown releases the whole graph. */
    runId?: string
    /** PROJ-164: the run's ROOT deployment, which is what the preview row attaches to. */
    deploymentId?: string
}

export type PreviewProvisionResult = {
    action: 'provisioned' | 'cleaned' | 'skipped'
    reason: string
    host: string | null
    dnsRecord: { name: string; type: string; content: string } | null
    routeApplied: boolean
    recorded: boolean
    /** Cleanup only: the preview's runner resource was removed. */
    resourceRemoved?: boolean
}

/** What resolving the preview host reads: the routing service and what it reads in turn. */
type RoutingRequirements = DomainRouting | RequirementsOf<DomainRoutingShape>

/** What resolving the DNS target reads: this node's access point and what it reads in turn. */
type AccessPointRequirements =
    PublicAccessPoint | RequirementsOf<PublicAccessPointShape>

/** What the DNS record steps read: the Cloudflare DNS provider and what it reads in turn. */
type DnsRequirements =
    | CloudflareDnsProviderService
    | RequirementsOf<CloudflareDnsProviderServiceShape>

/** What recording and expiring preview rows read: the store and what it reads in turn. */
type StoreRequirements =
    PreviewEnvironmentStore | RequirementsOf<PreviewEnvironmentStoreShape>

/** What stopping a retired preview's runner resource reads: the runtime relay. */
type TeardownRequirements =
    DeploymentTriggerGateway | RequirementsOf<DeploymentTriggerGatewayShape>

/** Everything provisioning a preview reads, end to end. */
type ProvisioningRequirements =
    | RoutingRequirements
    | AccessPointRequirements
    | DnsRequirements
    | StoreRequirements

/** DEPLOY-108: whether the project's preview quota admits this preview, and why not. */
export type PreviewAdmission = {
    allowed: boolean
    reason: string
}

/** DEPLOY-107: whether the provisioning job was queued, and why not. */
export type PreviewEnqueueResult = {
    accepted: boolean
    reason: string
}

/** Admission plus the deployment and TTL the provisioning steps need, read once. */
type PreviewPlan = {
    admission: PreviewAdmission
    deploymentId: string | null
    ttlHours: number | null
    policy: PreviewPolicyLike
}

/** Extend/destroy answer for the preview list endpoints. */
export type PreviewMutationResult = {
    previewId: string
    /** Set by extend: the new expiry. */
    expiresAt: string | null
    /** Set by destroy. */
    destroyed: boolean
    /** The runner resource was removed (or was already absent). */
    resourceRemoved: boolean
    /** No preview row exists for this id. */
    alreadyGone: boolean
}

/** An expired or orphaned preview as a sweep sees it. */
export type ExpiredPreview = {
    id: string
    serviceId: string
    previewName: string
    fullDomain: string
}

const skipped = (): PreviewProvisionResult => ({
    action: 'skipped',
    reason: 'no_domain_mapping',
    host: null,
    dnsRecord: null,
    routeApplied: false,
    recorded: false,
})

/**
 * DEPLOY-107: how many previews may provision at once. A burst of PR webhooks
 * queues behind this instead of stampeding DNS and Traefik.
 */
const PROVISION_CONCURRENCY = 4

/** DEPLOY-107: a provisioning step gets three attempts before its failure lands on the row. */
const retryProvisioningStep = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
        Effect.retry({ schedule: Schedule.spaced('200 millis'), times: 2 })
    )

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PreviewProvisioningService extends Context.Service<
    PreviewProvisioningService,
    PreviewProvisioningServiceShape
>()('fleet/PreviewProvisioningService') {
    static readonly live = class PreviewProvisioningServiceImpl implements PreviewProvisioningServiceShape {
        /** The bounded provisioning queue; the module wires the default. */
        private readonly slots: Semaphore.Semaphore

        constructor(concurrency = PROVISION_CONCURRENCY) {
            this.slots = Semaphore.makeUnsafe(concurrency)
        }

        /**
         * The preview host, or null when the service has no domain mapping.
         *
         * A preview is ONE label under the shared zone. The service's own domain can be a subdomain
         * (`agent.sebille.dev`), whose wildcard certificate does not exist on a free zone; the host
         * then moves to the zone above it (`preview-x.sebille.dev`), where `*.sebille.dev` covers it.
         */
        private resolveHost(
            serviceId: string,
            previewName: string,
            policy?: PreviewPolicyLike,
            context?: {
                prNumber?: number | null
                branchName?: string | null
                serviceName?: string
            }
        ): Effect.Effect<string | null, unknown, RoutingRequirements> {
            return Effect.gen(function* () {
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                if (!primary) return null
                const labels = primary.domain.split('.').filter(Boolean)
                const zone =
                    labels.length > 2
                        ? labels.slice(1).join('.')
                        : primary.domain
                const pattern = policy?.urlPattern
                if (
                    pattern !== undefined &&
                    pattern !== 'pr-{number}.{service}.{domain}'
                ) {
                    return applyPreviewUrlPattern(pattern, {
                        number: context?.prNumber ?? 0,
                        service: context?.serviceName ?? previewName,
                        branch: context?.branchName ?? null,
                        domain: zone,
                    })
                }
                return `${previewName}.${zone}`
            })
        }

        /**
         * Resolve the DNS target for preview records from the node's PUBLIC ACCESS POINT (global relay):
         * tunnel hostname first (CNAME), else the configured address — which may be an IP (A/AAAA) or a
         * hostname (CNAME), detected with node:net isIP. Never from env vars.
         */
        private resolveDnsTarget(): Effect.Effect<
            { kind: 'hostname' | 'ip'; value: string } | null,
            unknown,
            AccessPointRequirements
        > {
            return Effect.gen(function* () {
                const accessPoint = yield* PublicAccessPoint
                const point = yield* accessPoint.getAccessPoint()
                if (point.kind === 'tunnel' && point.address) {
                    return {
                        kind: 'hostname' as const,
                        value: point.address,
                    }
                }
                if (point.configured && point.address) {
                    const address = point.address.trim()
                    if (!address) return null
                    return isIP(address.split('/')[0] ?? '') === 0
                        ? { kind: 'hostname' as const, value: address }
                        : { kind: 'ip' as const, value: address }
                }
                return null
            })
        }

        /**
         * Create the preview host's record on the first DNS provider account whose zone covers it.
         * Nothing is created (null) when no account, no zone or no DNS target is available.
         */
        private createPreviewRecord(
            host: string
        ): Effect.Effect<
            { name: string; type: string; content: string } | null,
            unknown,
            DnsRequirements | AccessPointRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const dns = yield* CloudflareDnsProviderService
                const provider = yield* dns.findFirstActiveProvider()
                if (!provider) return null
                const zone = yield* dns.findZoneForHostname(provider, host)
                if (!zone) return null
                // Idempotent: a bounded retry after a partially-applied call must not
                // leave a second record for the same host behind.
                const existing: DnsProviderRecord[] = yield* dns.listRecords(
                    provider,
                    zone.zoneId
                )
                const found = existing.find((record) => record.name === host)
                if (found !== undefined) {
                    return {
                        name: found.name,
                        type: found.type,
                        content: found.content,
                    }
                }
                const target = yield* this.resolveDnsTarget()
                if (!target) return null
                const created = yield* dns.createRecord(provider, {
                    zoneId: zone.zoneId,
                    type: target.kind === 'hostname' ? 'CNAME' : 'A',
                    name: host,
                    content: target.value,
                    ttl: 1,
                    proxied: true,
                })
                return {
                    name: created.name,
                    type: created.type,
                    content: created.content,
                }
            })
        }

        /** The preview host's record, with the account and zone holding it, when a DNS provider covers its zone. */
        private findPreviewRecord(host: string): Effect.Effect<
            {
                provider: DnsProviderAccountRef
                zoneId: string
                record: DnsProviderRecord
            } | null,
            unknown,
            DnsRequirements
        > {
            return Effect.gen(function* () {
                const dns = yield* CloudflareDnsProviderService
                const provider = yield* dns.findFirstActiveProvider()
                if (!provider) return null
                const zone = yield* dns.findZoneForHostname(provider, host)
                if (!zone) return null
                const records: DnsProviderRecord[] = yield* dns.listRecords(
                    provider,
                    zone.zoneId
                )
                const record = records.find((r) => r.name === host)
                return record ? { provider, zoneId: zone.zoneId, record } : null
            })
        }

        private deletePreviewRecord(found: {
            provider: DnsProviderAccountRef
            zoneId: string
            record: DnsProviderRecord
        }): Effect.Effect<void, unknown, DnsRequirements> {
            return Effect.gen(function* () {
                const dns = yield* CloudflareDnsProviderService
                yield* dns.deleteRecord(
                    found.provider,
                    found.zoneId,
                    found.record.id
                )
            })
        }

        /**
         * DEPLOY-108: decide admission and read what provisioning needs, once.
         *
         * The project's `maxPreviewEnvironments` cap is checked BEFORE any route
         * or DNS record exists: refreshing an existing preview is always
         * allowed, a new one above the cap is refused, so the quota leaves
         * nothing half-created behind. The TTL comes from the project's
         * `autoCleanupDays`.
         */
        private assess(
            input: PreviewProvisionInput
        ): Effect.Effect<PreviewPlan, unknown, StoreRequirements> {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                const policy = yield* store.findPolicyForService(
                    input.serviceId
                )
                const policyRecord = policy
                if (!policyRecord.enabled) {
                    return {
                        admission: {
                            allowed: false,
                            reason: 'previews_disabled',
                        },
                        deploymentId: null,
                        ttlHours: null,
                        policy,
                    } satisfies PreviewPlan
                }
                const canonical =
                    typeof policy.urlPattern === 'string' &&
                    typeof policy.baseline === 'string' &&
                    typeof policy.source === 'string'
                        ? (policy as PreviewPolicy)
                        : null
                const problems =
                    policy.problems ??
                    (canonical === null ? [] : previewPolicyProblems(canonical))
                if (problems.length > 0) {
                    return {
                        admission: {
                            allowed: false,
                            reason: problems[0] ?? 'preview_policy_invalid',
                        },
                        deploymentId: null,
                        ttlHours: null,
                        policy,
                    } satisfies PreviewPlan
                }
                // A branch preview has no pull request; it is admitted exactly like one and gets a
                // row. Returning early here wrote no row for every `preview*` branch, so the host
                // existed with nothing recording or expiring it.

                // A preview RUN names its ROOT deployment: attach to that one, never to
                // whichever service (a dependency of the run) deployed most recently.
                const latest =
                    input.deploymentId === undefined
                        ? yield* store.findLatestDeploymentByService(
                              input.serviceId
                          )
                        : null
                const deploymentId = input.deploymentId ?? latest?.id ?? null
                const maxPreviews = policy.maxConcurrent
                const ttlHours =
                    policy.ttl === 'merged'
                        ? null
                        : typeof policy.ttlHours === 'number'
                          ? policy.ttlHours
                          : policy.autoCleanupDays * 24

                const existing = yield* store.findActiveBySubdomain(
                    input.previewName
                )
                if (existing === null) {
                    const active = yield* store.countActiveForServiceProject(
                        input.serviceId
                    )
                    if (active >= maxPreviews) {
                        return {
                            admission: {
                                allowed: false,
                                reason: 'preview_cap_reached',
                            },
                            deploymentId,
                            ttlHours,
                            policy,
                        } satisfies PreviewPlan
                    }
                }

                return {
                    admission: { allowed: true, reason: 'admitted' },
                    deploymentId,
                    ttlHours,
                    policy,
                } satisfies PreviewPlan
            })
        }

        /**
         * DEPLOY-107: run one provisioning step with bounded retries. Its failure
         * is collected and answered with the fallback — the other steps still run,
         * and the row carries the reason.
         */
        private step<A, R>(
            label: string,
            run: () => Effect.Effect<A, unknown, R>,
            fallback: A,
            failures: string[]
        ): Effect.Effect<A, never, R> {
            return recover(retryProvisioningStep(run()), (error) => {
                failures.push(`${label}: ${describeFailure(error)}`)
                return Effect.logWarning(
                    `Preview ${label} step failed: ${describeFailure(error)}`
                ).pipe(Effect.as(fallback))
            })
        }

        /** DEPLOY-107: settle the row's provisioning state; a failed write never fails the preview. */
        private settleStatus(
            subdomain: string,
            status: PreviewProvisioningStatus,
            error?: string
        ): Effect.Effect<void, never, StoreRequirements> {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                yield* recover(
                    store
                        .markProvisioningStatus(subdomain, status, error)
                        .pipe(Effect.asVoid),
                    (cause) =>
                        Effect.logWarning(
                            `Preview ${subdomain} status not written (${status}): ${describeFailure(cause)}`
                        )
                )
            })
        }

        /**
         * DEPLOY-104: stop the runner resource behind a preview row. Best effort
         * like the DNS/route steps — a runtime failure is logged and the rest of
         * the teardown still runs, so a failed peer never leaves the route or the
         * row claiming the preview is live.
         */
        private teardownDeployment(
            deploymentId: string | null
        ): Effect.Effect<boolean, never, TeardownRequirements> {
            if (deploymentId === null) return Effect.succeed(false)
            return Effect.gen(function* () {
                const gateway = yield* DeploymentTriggerGateway
                return yield* recover(
                    gateway
                        .teardownPreview(deploymentId)
                        .pipe(Effect.map((result) => result.resourceRemoved)),
                    (error) =>
                        Effect.logWarning(
                            `Preview resource teardown failed for deployment ${deploymentId}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )
            })
        }

        /**
         * PROJ-164: release what a preview RUN created. Like the single-deployment
         * teardown, best effort — a runtime failure is logged and the rest of the
         * teardown still runs.
         */
        private teardownRun(
            runId: string
        ): Effect.Effect<boolean, never, TeardownRequirements> {
            return Effect.gen(function* () {
                const gateway = yield* DeploymentTriggerGateway
                return yield* recover(
                    gateway
                        .teardownPreviewRun(runId)
                        .pipe(
                            Effect.map((result) => result.released.length > 0)
                        ),
                    (error) =>
                        Effect.logWarning(
                            `Preview run teardown failed for ${runId}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )
            })
        }

        /**
         * DEPLOY-108: whether the project's preview quota admits this preview.
         * The webhook asks BEFORE deploying the preview run, so a refused
         * preview leaves no container, route or DNS record behind.
         */
        canProvisionPreview(
            input: PreviewProvisionInput
        ): ReturnType<PreviewProvisioningServiceShape['canProvisionPreview']> {
            return this.assess(input).pipe(Effect.map((plan) => plan.admission))
        }

        /**
         * DEPLOY-107: queue the provisioning and answer now. The queue is
         * bounded (`PROVISION_CONCURRENCY` at once) and the job settles the
         * preview row, so a failure is visible instead of sitting in a log.
         */
        enqueuePreview(
            input: PreviewProvisionInput
        ): ReturnType<PreviewProvisioningServiceShape['enqueuePreview']> {
            return Effect.gen({ self: this }, function* () {
                const plan = yield* this.assess(input)
                if (!plan.admission.allowed) {
                    yield* Effect.logWarning(
                        `Preview ${input.previewName} not queued: ${plan.admission.reason}`
                    )
                    return {
                        accepted: false,
                        reason: plan.admission.reason,
                    } satisfies PreviewEnqueueResult
                }

                yield* this.slots
                    .withPermits(1)(this.provisionWithPlan(input, plan))
                    .pipe(Effect.forkDetach, Effect.asVoid)

                return {
                    accepted: true,
                    reason: 'preview_provisioning_queued',
                } satisfies PreviewEnqueueResult
            })
        }

        provisionPreview(
            input: PreviewProvisionInput
        ): ReturnType<PreviewProvisioningServiceShape['provisionPreview']> {
            return Effect.gen({ self: this }, function* () {
                const plan = yield* this.assess(input)
                if (!plan.admission.allowed) {
                    yield* Effect.logWarning(
                        `Preview ${input.previewName} not provisioned: ${plan.admission.reason}`
                    )
                    return { ...skipped(), reason: plan.admission.reason }
                }
                return yield* this.provisionWithPlan(input, plan)
            })
        }

        /**
         * The provisioning steps themselves. The row is written FIRST (state
         * `provisioning`), so a step failure has somewhere to be surfaced; the
         * steps are best effort and retried in a bounded way, and the row
         * settles to `ready` or `failed` with the reason.
         */
        private provisionWithPlan(
            input: PreviewProvisionInput,
            plan: PreviewPlan
        ): Effect.Effect<
            PreviewProvisionResult,
            unknown,
            ProvisioningRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                // 1. Resolve the preview host from the service's primary domain mapping.
                const host = yield* this.resolveHost(
                    input.serviceId,
                    input.previewName,
                    plan.policy,
                    {
                        prNumber: input.prNumber,
                        branchName: input.branchName,
                    }
                )
                if (host === null) return skipped()

                // 2. Record the row before the steps run (the FK needs a deployment).
                const store = yield* PreviewEnvironmentStore
                const recorded =
                    plan.deploymentId === null
                        ? false
                        : yield* recover(
                              retryProvisioningStep(
                                  store.upsertPreview({
                                      deploymentId: plan.deploymentId,
                                      subdomain: input.previewName,
                                      fullDomain: host,
                                      branchName: input.branchName ?? undefined,
                                      pullRequestUrl:
                                          input.pullRequestUrl ?? undefined,
                                      ttlHours: plan.ttlHours,
                                      provisioningStatus: 'provisioning',
                                      ...(input.runId === undefined
                                          ? {}
                                          : { runId: input.runId }),
                                  })
                              ).pipe(Effect.as(true)),
                              (error) =>
                                  Effect.logWarning(
                                      `Preview row not written for ${host}: ${describeFailure(error)}`
                                  ).pipe(Effect.as(false))
                          )

                const failures: string[] = []

                // 3. DNS record (only when a provider covers the host's zone).
                const dnsRecord = yield* this.step(
                    'dns',
                    () => this.createPreviewRecord(host),
                    null,
                    failures
                )

                // 4. Temporary Traefik route.
                const routing = yield* DomainRouting
                const route = yield* this.step(
                    'route',
                    () =>
                        routing.addPreviewRoute(input.serviceId, host, {
                            sslEnabled: true,
                        }),
                    null,
                    failures
                )
                const routeApplied = route !== null
                // G09: attach the persisted auth middleware to the preview
                // route and flip the recorded access state to active. When the
                // database is not wired (unit harnesses) this hook is skipped.
                if (route !== null && plan.policy.protection !== 'none') {
                    yield* this.step(
                        'protection',
                        () =>
                            Effect.gen(function* () {
                                const database =
                                    yield* Effect.serviceOption(FleetDb)
                                if (Option.isNone(database)) return true
                                const bound = yield* Effect.tryPromise({
                                    try: async (signal) => {
                                        signal.throwIfAborted()
                                        const result =
                                            await bindPreviewProtectionRoute(
                                                database.value as never,
                                                {
                                                    serviceId: input.serviceId,
                                                    host,
                                                    mode: plan.policy
                                                        .protection,
                                                    previewName:
                                                        input.previewName,
                                                }
                                            )
                                        signal.throwIfAborted()
                                        return result
                                    },
                                    catch: (error) =>
                                        error instanceof Error
                                            ? error
                                            : new Error(String(error)),
                                })
                                if (!bound.bound) {
                                    return yield* Effect.fail(
                                        new Error(bound.reason)
                                    )
                                }
                                return true
                            }),
                        false,
                        failures
                    )
                }

                if (recorded) {
                    yield* this.settleStatus(
                        input.previewName,
                        failures.length === 0 ? 'ready' : 'failed',
                        failures.length === 0 ? undefined : failures.join('; ')
                    )
                }

                yield* Effect.logInfo(
                    `Preview provisioned: ${host} (dns=${dnsRecord ? 'yes' : 'no'}, route=${String(routeApplied)}, recorded=${String(recorded)}, failures=${String(failures.length)})`
                )
                return {
                    action: 'provisioned',
                    reason:
                        failures.length === 0
                            ? 'preview_provisioned'
                            : 'preview_provisioning_failed',
                    host,
                    dnsRecord,
                    routeApplied,
                    recorded,
                } satisfies PreviewProvisionResult
            })
        }

        cleanupPreview(
            input: PreviewProvisionInput
        ): ReturnType<PreviewProvisioningServiceShape['cleanupPreview']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PreviewEnvironmentStore
                const policy = yield* store
                    .findPolicyForService(input.serviceId)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview policy lookup during cleanup failed: ${describeFailure(error)}`
                            ).pipe(Effect.as(undefined))
                        )
                    )
                const host = yield* this.resolveHost(
                    input.serviceId,
                    input.previewName,
                    policy,
                    {
                        prNumber: input.prNumber,
                        branchName: input.branchName,
                    }
                )
                if (host === null) return skipped()

                // Deactivate the route.
                const routing = yield* DomainRouting
                const routeApplied = yield* recover(
                    routing.removePreviewRoute(input.serviceId, host),
                    (error) =>
                        Effect.logWarning(
                            `Preview route cleanup failed for ${host}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )

                // Remove the DNS record if a provider covers the zone.
                let dnsRecord: {
                    name: string
                    type: string
                    content: string
                } | null = null
                const found = yield* recover(
                    this.findPreviewRecord(host),
                    (error) =>
                        Effect.logWarning(
                            `Preview DNS lookup during cleanup failed for ${host}: ${describeFailure(error)}`
                        ).pipe(Effect.as(null))
                )
                if (found !== null) {
                    dnsRecord = {
                        name: found.record.name,
                        type: found.record.type,
                        content: found.record.content,
                    }
                    yield* recover(this.deletePreviewRecord(found), (error) =>
                        Effect.logWarning(
                            `Preview DNS record removal failed for ${host}: ${describeFailure(error)}`
                        )
                    )
                }

                // Stop the runner resource behind the preview (DEPLOY-104). The
                // row is read BEFORE it is deactivated, because the id is what
                // names the deployment to tear down.
                const active = yield* store
                    .findActiveBySubdomain(input.previewName)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview row lookup during cleanup failed for ${host}: ${describeFailure(error)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                // A preview provisioned as a RUN releases the whole run: its root deployment is
                // only one member of the graph. Older rows (no runId) keep the single-deployment
                // teardown, which is also what a fallback single-service deploy produced.
                const resourceRemoved =
                    active?.runId != null
                        ? yield* this.teardownRun(active.runId)
                        : yield* this.teardownDeployment(
                              active?.deploymentId ?? null
                          )

                // Mark any matching preview rows inactive.
                yield* store.deactivateByFullDomain(host)

                yield* Effect.logInfo(
                    `Preview cleaned: ${host} (route=${String(routeApplied)}, resource=${String(resourceRemoved)})`
                )
                return {
                    action: 'cleaned',
                    reason: input.reason ?? 'preview_cleaned',
                    host,
                    dnsRecord,
                    routeApplied,
                    recorded: false,
                    resourceRemoved,
                } satisfies PreviewProvisionResult
            })
        }

        /**
         * Deactivate an expired preview row (TTL scheduler): deactivates the traefik route and removes
         * the DNS record, the same cleanup as a PR close.
         */
        expirePreview(
            previewId: string,
            serviceId: string,
            previewName: string
        ): ReturnType<PreviewProvisioningServiceShape['expirePreview']> {
            return Effect.gen({ self: this }, function* () {
                return yield* this.cleanupPreview({
                    serviceId,
                    previewName,
                    trigger: 'ttl_expired',
                    reason: 'preview_ttl_expired',
                    deliveryId: `ttl-${previewId}`,
                })
            })
        }

        /**
         * Push a preview's TTL out (WEB-048 / DEPLOY-108). Extends from the
         * current expiry when it is still in the future, so repeated clicks do
         * not shorten a preview.
         */
        extendPreview(
            previewId: string,
            hours = 24
        ): ReturnType<PreviewProvisioningServiceShape['extendPreview']> {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                const row = yield* store.findById(previewId)
                if (!row) {
                    return {
                        previewId,
                        expiresAt: null,
                        destroyed: false,
                        resourceRemoved: false,
                        alreadyGone: true,
                    } satisfies PreviewMutationResult
                }

                const now = new Date()
                const base =
                    row.expiresAt && row.expiresAt.getTime() > now.getTime()
                        ? row.expiresAt
                        : now
                const expiresAt = new Date(
                    base.getTime() + Math.max(1, hours) * 3_600_000
                )
                const updated = yield* store.extendExpiry(previewId, expiresAt)
                return {
                    previewId,
                    expiresAt: updated ? expiresAt.toISOString() : null,
                    destroyed: false,
                    resourceRemoved: false,
                    alreadyGone: updated === null,
                } satisfies PreviewMutationResult
            })
        }

        /**
         * Destroy a preview now (WEB-048 / DEPLOY-108), the same teardown as a
         * PR close: route + DNS + runner resource + row. Idempotent — a second
         * call answers `alreadyGone` instead of failing.
         */
        destroyPreview(
            previewId: string,
            reason = 'preview_destroyed'
        ): ReturnType<PreviewProvisioningServiceShape['destroyPreview']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* PreviewEnvironmentStore
                const row = yield* store.findById(previewId)
                if (!row) {
                    return {
                        previewId,
                        expiresAt: null,
                        destroyed: false,
                        resourceRemoved: false,
                        alreadyGone: true,
                    } satisfies PreviewMutationResult
                }

                const resourceRemoved =
                    row.runId != null
                        ? yield* this.teardownRun(row.runId)
                        : yield* this.teardownDeployment(row.deploymentId)

                const routing = yield* DomainRouting
                yield* recover(
                    routing.removePreviewRoute(row.serviceId, row.fullDomain),
                    (error) =>
                        Effect.logWarning(
                            `Preview route cleanup failed for ${row.fullDomain}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )

                const found = yield* recover(
                    this.findPreviewRecord(row.fullDomain),
                    (error) =>
                        Effect.logWarning(
                            `Preview DNS lookup during destroy failed for ${row.fullDomain}: ${describeFailure(error)}`
                        ).pipe(Effect.as(null))
                )
                if (found !== null) {
                    yield* recover(this.deletePreviewRecord(found), (error) =>
                        Effect.logWarning(
                            `Preview DNS record removal failed for ${row.fullDomain}: ${describeFailure(error)}`
                        )
                    )
                }

                yield* store.deactivateById(previewId)
                yield* Effect.logInfo(
                    `Preview destroyed: ${row.fullDomain} (${reason}, resource=${String(resourceRemoved)})`
                )

                return {
                    previewId,
                    expiresAt: null,
                    destroyed: true,
                    resourceRemoved,
                    alreadyGone: false,
                } satisfies PreviewMutationResult
            })
        }

        /** Active preview environments that have expired (expiresAt < now). Used by the TTL cleanup scheduler. */
        findExpiredPreviews(
            now: Date = new Date()
        ): ReturnType<PreviewProvisioningServiceShape['findExpiredPreviews']> {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                const rows = yield* store.findExpired(now)
                return rows.map((r): ExpiredPreview => ({
                    id: r.id,
                    serviceId: r.serviceId,
                    previewName: r.subdomain,
                    fullDomain: r.fullDomain,
                }))
            })
        }

        /**
         * DEPLOY-104: active previews nothing serves any more (the deployment behind
         * them failed or was cancelled, or the row has no expiry at all). The daily
         * orphan sweep destroys them through `destroyPreview`, exactly like a PR close.
         */
        findOrphanedPreviews(): ReturnType<
            PreviewProvisioningServiceShape['findOrphanedPreviews']
        > {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                const rows = yield* store.findOrphaned()
                return rows.map((r): ExpiredPreview => ({
                    id: r.id,
                    serviceId: r.serviceId,
                    previewName: r.subdomain,
                    fullDomain: r.fullDomain,
                }))
            })
        }

        /** The project's previews with TTL, PR link and resource facts (WEB-048). */
        listProjectPreviews(
            projectId: string
        ): ReturnType<PreviewProvisioningServiceShape['listProjectPreviews']> {
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                return yield* store.listByProject(projectId)
            })
        }
    }
}

/**
 * The preview lifecycle as the webhook dispatch and the TTL scheduler call it. Each operation names
 * the collaborators it yields, plus what those collaborators read in turn.
 */
export type PreviewProvisioningServiceShape = {
    readonly provisionPreview: (
        input: PreviewProvisionInput
    ) => Effect.Effect<
        PreviewProvisionResult,
        unknown,
        ProvisioningRequirements
    >
    /** DEPLOY-108: quota admission, asked before a preview run is deployed. */
    readonly canProvisionPreview: (
        input: PreviewProvisionInput
    ) => Effect.Effect<PreviewAdmission, unknown, StoreRequirements>
    /** DEPLOY-107: queue the bounded provisioning job and answer immediately. */
    readonly enqueuePreview: (
        input: PreviewProvisionInput
    ) => Effect.Effect<PreviewEnqueueResult, unknown, ProvisioningRequirements>
    readonly cleanupPreview: (
        input: PreviewProvisionInput
    ) => Effect.Effect<
        PreviewProvisionResult,
        unknown,
        | RoutingRequirements
        | DnsRequirements
        | StoreRequirements
        | TeardownRequirements
    >
    readonly expirePreview: (
        previewId: string,
        serviceId: string,
        previewName: string
    ) => Effect.Effect<
        PreviewProvisionResult,
        unknown,
        | RoutingRequirements
        | DnsRequirements
        | StoreRequirements
        | TeardownRequirements
    >
    readonly extendPreview: (
        previewId: string,
        hours?: number
    ) => Effect.Effect<PreviewMutationResult, unknown, StoreRequirements>
    readonly destroyPreview: (
        previewId: string,
        reason?: string
    ) => Effect.Effect<
        PreviewMutationResult,
        unknown,
        | RoutingRequirements
        | DnsRequirements
        | StoreRequirements
        | TeardownRequirements
    >
    readonly listProjectPreviews: (
        projectId: string
    ) => Effect.Effect<ProjectPreviewRow[], unknown, StoreRequirements>
    readonly findExpiredPreviews: (
        now?: Date
    ) => Effect.Effect<ExpiredPreview[], unknown, StoreRequirements>
    readonly findOrphanedPreviews: () => Effect.Effect<
        ExpiredPreview[],
        unknown,
        StoreRequirements
    >
}
