/**
 * Preview Provisioning Service
 *
 * Makes preview deployments actually reachable. Called by the GitHub webhook
 * dispatch after a preview lifecycle decision:
 *
 *  1. Resolve the preview host from the service's PRIMARY domain mapping
 *     (e.g. `pr-123.example.com` where `example.com` is a provider-owned org
 *     domain). Fully data-driven — no `.local` placeholder, no env vars.
 *  2. If a DNS provider account covers the host's zone, create the DNS record
 *     (CNAME → tunnel hostname, or A → public IP) from the node network config.
 *  3. Add a temporary Traefik route for the preview host (stable mappings
 *     untouched).
 *  4. Record the preview in `preview_environments` when a matching deployment
 *     exists (the FK requires a deploymentId).
 *
 * Cleanup deactivates the route, removes the DNS record, and marks the row
 * inactive.
 *
 * The DNS, route and row steps are best effort: one failing is logged and the others still run.
 */
import { Context, Effect } from 'effect'

import { isIP } from 'node:net'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { describeFailure, recover } from '@/core/effects'
import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from '@/modules/providers/dns/cloudflare/services/cloudflare-dns-provider.service'
import type {
    DnsProviderAccountRef,
    DnsProviderRecord,
} from '@/modules/providers/dns/shared/dns-provider.interface'

import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
    type ProjectPreviewRow,
} from '../repositories/preview-environment.repository'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from './deployment-trigger.gateway'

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

/** An expired preview as the TTL scheduler sees it. */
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

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PreviewProvisioningService extends Context.Service<
    PreviewProvisioningService,
    PreviewProvisioningServiceShape
>()('fleet/PreviewProvisioningService') {
    static readonly live = class PreviewProvisioningServiceImpl implements PreviewProvisioningServiceShape {
        /** The preview host under the service's primary domain, or null when the service has no domain mapping. */
        private resolveHost(
            serviceId: string,
            previewName: string
        ): Effect.Effect<string | null, unknown, RoutingRequirements> {
            return Effect.gen(function* () {
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                return primary ? `${previewName}.${primary.domain}` : null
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
         * Record the preview row when the pull request has a deployment to attach
         * it to. The TTL comes from the project (`autoCleanupDays`) and the
         * project's preview cap is enforced here: refreshing an existing preview
         * is always allowed, creating a new one above the cap is skipped.
         */
        private recordPreviewRow(
            input: PreviewProvisionInput,
            host: string
        ): Effect.Effect<boolean, unknown, StoreRequirements> {
            return Effect.gen(function* () {
                if (input.prNumber == null) {
                    return false
                }

                // Find a deployment for this service whose source config matches the PR. A preview
                // RUN names its ROOT deployment: attach to that one, never to whichever service
                // (a dependency of the run) deployed most recently.
                const store = yield* PreviewEnvironmentStore
                const latest =
                    input.deploymentId === undefined
                        ? yield* store.findLatestDeploymentByService(
                              input.serviceId
                          )
                        : null
                const deploymentId = input.deploymentId ?? latest?.id
                if (deploymentId === undefined) {
                    return false
                }

                const policy = yield* store.findPolicyForService(
                    input.serviceId
                )
                const existing = yield* store.findActiveBySubdomain(
                    input.previewName
                )
                if (existing === null && policy.maxPreviews !== null) {
                    const active = yield* store.countActiveForServiceProject(
                        input.serviceId
                    )
                    if (active >= policy.maxPreviews) {
                        yield* Effect.logWarning(
                            `Preview ${input.previewName} not recorded: ${String(active)} active previews already reach the project cap of ${String(policy.maxPreviews)}`
                        )
                        return false
                    }
                }

                yield* store.upsertPreview({
                    deploymentId,
                    subdomain: input.previewName,
                    fullDomain: host,
                    branchName: input.branchName ?? undefined,
                    pullRequestUrl: input.pullRequestUrl ?? undefined,
                    ttlHours: policy.ttlHours,
                    ...(input.runId === undefined ? {} : { runId: input.runId }),
                })

                return true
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
                            Effect.map(
                                (result) => result.released.length > 0
                            )
                        ),
                    (error) =>
                        Effect.logWarning(
                            `Preview run teardown failed for ${runId}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )
            })
        }

        provisionPreview(
            input: PreviewProvisionInput
        ): ReturnType<PreviewProvisioningServiceShape['provisionPreview']> {
            return Effect.gen({ self: this }, function* () {
                // 1. Resolve the preview host from the service's primary domain mapping.
                const host = yield* this.resolveHost(
                    input.serviceId,
                    input.previewName
                )
                if (host === null) return skipped()

                // 2. DNS record (only when a provider covers the host's zone).
                const dnsRecord = yield* recover(
                    this.createPreviewRecord(host),
                    (error) =>
                        Effect.logWarning(
                            `Preview DNS provisioning skipped for ${host}: ${describeFailure(error)}`
                        ).pipe(Effect.as(null))
                )

                // 3. Temporary Traefik route.
                const routing = yield* DomainRouting
                const routeApplied = yield* recover(
                    routing
                        .addPreviewRoute(input.serviceId, host, {
                            sslEnabled: true,
                        })
                        .pipe(Effect.map((route) => route !== null)),
                    (error) =>
                        Effect.logWarning(
                            `Preview route provisioning skipped for ${host}: ${describeFailure(error)}`
                        ).pipe(Effect.as(false))
                )

                // 4. Record the preview row when a matching deployment exists.
                const recorded = yield* this.recordPreviewRow(input, host)

                yield* Effect.logInfo(
                    `Preview provisioned: ${host} (dns=${dnsRecord ? 'yes' : 'no'}, route=${String(routeApplied)}, recorded=${String(recorded)})`
                )
                return {
                    action: 'provisioned',
                    reason: 'preview_provisioned',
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
                const host = yield* this.resolveHost(
                    input.serviceId,
                    input.previewName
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
                const store = yield* PreviewEnvironmentStore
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
        | RoutingRequirements
        | AccessPointRequirements
        | DnsRequirements
        | StoreRequirements
    >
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
}
