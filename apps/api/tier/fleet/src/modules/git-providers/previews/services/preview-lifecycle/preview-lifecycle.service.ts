/**
 * Pull-request preview lifecycle — the ONE place a verified PR event becomes a
 * preview deployment, a status check, or a teardown.
 *
 * Shape of an event:
 *
 *   opened / synchronize / reopened
 *     → every service linked to the provider repository
 *     → admission (project preview quota) and a fork guard BEFORE any deployment
 *     → deploy the PR ref into the PREVIEW environment (never production)
 *     → provision the host/route/DNS, then settle `ready | failed`
 *     → publish the check (`queued → in_progress → success | failure`)
 *
 *   closed / merged
 *     → every preview row of the PR is destroyed through the same cleanup path
 *       as an operator's remove and the TTL sweep
 *
 * Idempotency is per `(connection, repository, PR, service)` and the delivery
 * id: a redelivery is answered from the stored row, a same-SHA delivery without
 * a new commit touches the row without redeploying, and a destroyed row is a
 * new lifecycle only when an explicit synchronize/reopen names it again.
 */
import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    evaluatePreviewTriggerRules,
    previewPolicyProblems,
    previewPolicyTtlAt,
    resolvePreviewPolicy,
    type PreviewPolicy,
    type PreviewTriggerEvent,
} from '@deployer/runtime-contracts'
import type {
    PullRequestPreviewRow,
    PullRequestPreviewStatus,
} from '@deployer/schema/global/platform/preview-environment'

import { describeFailure } from '@deployer/shared/core/utils/effects'
import { FleetDb } from '@/core/database/fleet-db'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
} from '@/core/fleet.errors'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import {
    GitProviderSignatureService,
    type GitProviderWebhookHeaderBag,
} from '@/modules/git-providers/services/git-provider-signature/git-provider-signature.service'
import type {
    GitProviderConnectionSecrets,
    GitProviderName,
    GitProviderStatusState,
} from '@/modules/git-providers/services/git-provider.types'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '@/modules/providers/code/github/services/deployment-trigger/deployment-trigger.gateway'
import { PreviewAdmissionGate } from '@/modules/previews/preview-admission.gate'
import {
    PreviewPolicyResolver,
    type PreviewPolicyResolution,
} from '@/modules/previews/preview-policy.service'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '@/modules/providers/code/github/services/preview-provisioning/preview-provisioning.service'

import {
    PullRequestPreviewsStore,
    type LinkedServiceRow,
    type PullRequestPreviewsStoreShape,
} from '../../repositories/pull-request-previews.repository'

import {
    parsePreviewEvent,
    previewDeliveryId,
    previewEventKey,
} from '../preview-event/preview-event.parser'
import {
    PreviewStatusService,
    type PreviewStatusServiceShape,
    type PreviewStatusTransitionInput,
} from '../preview-status/preview-status.service'

import type { ParsedPullRequestEvent } from '../preview-event/preview-event.parser'

/** The environment a PR preview runs in. A constant, never caller input. */
export const PREVIEW_ENVIRONMENT = 'preview'

const GIT_PROVIDERS: readonly GitProviderName[] = [
    'github',
    'gitlab',
    'bitbucket',
    'gitea',
]

export type PreviewLifecycleOutcome = {
    id: string
    serviceId: string
    status: PullRequestPreviewStatus
    /** Why the delivery did not provision/update, when it did not. */
    reason: string | null
}

export type PreviewWebhookAck = {
    received: true
    deliveryId: string
    /** The provider event key (`pull_request`, `merge_request`, …). */
    action: string
    previews: PreviewLifecycleOutcome[]
}

export type PreviewTeardownOutcome = {
    id: string
    destroyed: boolean
    alreadyGone: boolean
    resourceRemoved: boolean
    status: PullRequestPreviewStatus
}

export type PreviewOperatorOutcome = {
    id: string
    serviceId: string
    status: PullRequestPreviewStatus
    reason: string | null
    deploymentId: string | null
}

export type PreviewTriggerInput = {
    serviceId: string
    connectionId: string
    pullRequestNumber: number
    headSha: string
    headBranch: string
    baseBranch: string
    pullRequestUrl?: string | null
    actorId: string
}

export type PreviewExtendOutcome = {
    id: string
    ttlAt: string | null
    previousTtlAt: string | null
    extendedHours: number
}

const PREVIEW_TRIGGER_EVENT_BY_ACTION: Partial<
    Record<ParsedPullRequestEvent['action'], PreviewTriggerEvent>
> = {
    opened: 'pr_opened',
    synchronize: 'pr_updated',
    reopened: 'pr_opened',
    closed: 'pr_closed',
    merged: 'pr_merged',
}

type StoreRequirements =
    PullRequestPreviewsStore | RequirementsOf<PullRequestPreviewsStoreShape>
type StatusRequirements =
    PreviewStatusService | RequirementsOf<PreviewStatusServiceShape>
type ProvisioningRequirements =
    PreviewProvisioningService | RequirementsOf<PreviewProvisioningServiceShape>
type GatewayRequirements =
    DeploymentTriggerGateway | RequirementsOf<DeploymentTriggerGatewayShape>
type ConnectionsRequirements =
    | GitProviderConnectionsStore
    | RequirementsOf<Context.Service.Shape<typeof GitProviderConnectionsStore>>

export type PreviewLifecycleRequirements =
    | FleetDb
    | DatabasePort
    | StoreRequirements
    | StatusRequirements
    | ProvisioningRequirements
    | GatewayRequirements
    | ConnectionsRequirements
    | GitProviderSignatureService

/** `pr-42-1a2b3c4d`: unique across services, DNS-safe, stable for one PR/service. */
export function previewNameFor(
    pullRequestNumber: number,
    serviceId: string
): string {
    return `pr-${String(pullRequestNumber)}-${serviceId
        .slice(0, 8)
        .toLowerCase()}`
}

/**
 * The ref a provider fetches a pull request's head from. GitHub and Gitea use
 * `refs/pull/<n>/head`, GitLab `refs/merge-requests/<iid>/head`, Bitbucket
 * `refs/pull-requests/<id>/from` — the refs the runtime's checkout resolves.
 */
export function pullRequestRef(
    provider: GitProviderName,
    pullRequestNumber: number
): string {
    switch (provider) {
        case 'github':
        case 'gitea':
            return `refs/pull/${String(pullRequestNumber)}/head`
        case 'gitlab':
            return `refs/merge-requests/${String(pullRequestNumber)}/head`
        case 'bitbucket':
            return `refs/pull-requests/${String(pullRequestNumber)}/from`
    }
}

function providerOf(value: string): GitProviderName | null {
    return GIT_PROVIDERS.find((provider) => provider === value) ?? null
}

export type RepositoryCoverage =
    | { readonly covered: true; readonly reason: null }
    | { readonly covered: false; readonly reason: string }

function covered(): RepositoryCoverage {
    return { covered: true, reason: null }
}

function refused(reason: string): RepositoryCoverage {
    return { covered: false, reason }
}

function absoluteUrl(value: string): URL | null {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
            ? url
            : null
    } catch {
        return null
    }
}

function normalizedPath(pathname: string): string {
    return pathname.replace(/\/+$/, '').toLowerCase()
}

function firstPathSegment(pathname: string): string | null {
    const segment = pathname.split('/').find((part) => part.length > 0)
    return segment === undefined ? null : segment.toLowerCase()
}

function normalizedAccount(accountLogin: string | null): string | null {
    if (accountLogin === null) return null
    const account = accountLogin.replace(/^@/, '').trim().toLowerCase()
    return account.length === 0 ? null : account
}

/**
 * A valid signature proves the delivery comes from a connection's account —
 * not that the payload may speak for EVERY repository the platform knows.
 * This gate binds the event to the connection before anything is provisioned:
 *
 *   github     the repository host is the connection's web host (the API host
 *              `api.github.com` maps to `github.com`), and its owner is the
 *              connection's account when one was recorded;
 *   gitlab     the repository URL is on the connection's instance, under its
 *   gitea      base path (Gitea may be mounted on a sub-path);
 *   bitbucket  the host is Bitbucket's and the first path segment is the
 *              connection's workspace.
 *
 * A repository URL that is not absolute cannot be checked and is refused.
 */
export function connectionCoversRepository(
    connection: GitProviderConnectionSecrets,
    event: ParsedPullRequestEvent
): RepositoryCoverage {
    const repository = absoluteUrl(event.repositoryUrl)
    if (repository === null) {
        return refused(
            `the delivery for ${event.repositoryFullName} carries no absolute repository URL`
        )
    }
    const base = absoluteUrl(connection.baseUrl)
    if (base === null) {
        return refused(
            `the ${connection.provider} connection has no usable base URL`
        )
    }
    const host = repository.host.toLowerCase()

    switch (connection.provider) {
        case 'github': {
            const baseHost = base.host.toLowerCase()
            const expectedHost =
                baseHost === 'api.github.com' ? 'github.com' : baseHost
            if (host !== expectedHost) {
                return refused(
                    `repository host '${host}' is not the connection host '${expectedHost}'`
                )
            }
            const account = normalizedAccount(connection.accountLogin)
            if (account !== null) {
                const owner =
                    event.repositoryFullName.split('/')[0]?.toLowerCase() ?? ''
                if (owner !== account) {
                    return refused(
                        `repository owner '${owner}' is not the connection account '${account}'`
                    )
                }
            }
            return covered()
        }
        case 'gitlab':
        case 'gitea': {
            if (host !== base.host.toLowerCase()) {
                return refused(
                    `repository host '${host}' is not the connection host '${base.host}'`
                )
            }
            const basePath = normalizedPath(base.pathname)
            if (basePath.length > 0) {
                const repositoryPath = normalizedPath(repository.pathname)
                if (
                    repositoryPath !== basePath &&
                    !repositoryPath.startsWith(`${basePath}/`)
                ) {
                    return refused(
                        `repository path '${repository.pathname}' is outside the connection base path '${base.pathname}'`
                    )
                }
            }
            return covered()
        }
        case 'bitbucket': {
            const baseHost = base.host.toLowerCase()
            const expectedHost =
                baseHost === 'api.bitbucket.org' ? 'bitbucket.org' : baseHost
            if (host !== expectedHost) {
                return refused(
                    `repository host '${host}' is not Bitbucket host '${expectedHost}'`
                )
            }
            const account = normalizedAccount(connection.accountLogin)
            if (account !== null) {
                const workspace = firstPathSegment(repository.pathname)
                if (workspace !== account) {
                    return refused(
                        `repository workspace '${workspace ?? '<none>'}' is not the connection workspace '${account}'`
                    )
                }
            }
            return covered()
        }
        default:
            return refused(
                `git provider '${connection.provider}' cannot be verified`
            )
    }
}

/** The preview URL as the provider should link it. */
function urlOfHost(host: string | null): string | null {
    if (host === null) return null
    return /^https?:\/\//.test(host) ? host : `https://${host}`
}

/**
 * Tag and implementation together: the tag is the contract, `live` the one
 * implementation. Every provider yields what it needs inside the operation
 * that needs it; the class carries no constructor dependency.
 */
export class PreviewLifecycleService extends Context.Service<
    PreviewLifecycleService,
    PreviewLifecycleServiceShape
>()('fleet/PreviewLifecycleService') {
    static readonly live = class PreviewLifecycleServiceImpl implements PreviewLifecycleServiceShape {
        /** Publish a check without letting a status-report failure abort the preview. */
        private publish(
            preview: PullRequestPreviewRow,
            state: GitProviderStatusState,
            input: PreviewStatusTransitionInput
        ): Effect.Effect<void, never, StatusRequirements> {
            return Effect.gen(function* () {
                const status = yield* PreviewStatusService
                yield* status.transition(preview, state, input).pipe(
                    Effect.asVoid,
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Preview status check not published for ${preview.previewName} (${state}): ${describeFailure(error)}`
                        )
                    )
                )
            })
        }

        /** The "Preview removed" check a teardown leaves behind. */
        private publishRemoval(
            preview: PullRequestPreviewRow,
            deliveryId: string
        ): Effect.Effect<void, never, StatusRequirements> {
            return Effect.gen(function* () {
                const status = yield* PreviewStatusService
                yield* status.remove(preview, deliveryId).pipe(
                    Effect.asVoid,
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Preview removal check not published for ${preview.previewName}: ${describeFailure(error)}`
                        )
                    )
                )
            })
        }

        /** Resolve the canonical policy when the resolver service is wired; absent = safe default. */
        private policyResolution(
            serviceId: string
        ): Effect.Effect<
            PreviewPolicyResolution | null,
            unknown,
            FleetDb | DatabasePort
        > {
            return Effect.gen(function* () {
                const option = yield* Effect.serviceOption(
                    PreviewPolicyResolver
                )
                if (Option.isNone(option)) return null
                return yield* option.value.forService(serviceId)
            })
        }

        private effectivePolicy(resolution: PreviewPolicyResolution | null): {
            policy: PreviewPolicy
            problems: readonly string[]
        } {
            if (resolution === null) {
                const policy = resolvePreviewPolicy({})
                return { policy, problems: previewPolicyProblems(policy) }
            }
            return {
                policy: resolution.policy,
                problems: previewPolicyProblems(resolution.policy, {
                    groupSettings: resolution.rawGroupSettings,
                }),
            }
        }

        private refusePreview(
            row: PullRequestPreviewRow,
            serviceId: string,
            event: Pick<ParsedPullRequestEvent, 'deliveryId'>,
            reason: string,
            description: string = `Preview not provisioned: ${reason}`
        ): Effect.Effect<
            PreviewLifecycleOutcome,
            unknown,
            StoreRequirements | StatusRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const skipped = yield* previews.markSkipped(row.id, reason)
                yield* this.publish(skipped ?? row, 'failure', {
                    description,
                    targetUrl: null,
                    deliveryId: event.deliveryId,
                })
                return {
                    id: row.id,
                    serviceId,
                    status: 'skipped',
                    reason,
                } satisfies PreviewLifecycleOutcome
            })
        }

        private operatorOutcome(
            previews: PullRequestPreviewsStoreShape,
            outcome: PreviewLifecycleOutcome,
            fallbackDeploymentId: string | null
        ): Effect.Effect<PreviewOperatorOutcome, unknown, StoreRequirements> {
            return Effect.gen(function* () {
                const latest = yield* previews.findById(outcome.id)
                return {
                    id: outcome.id,
                    serviceId: outcome.serviceId,
                    status: outcome.status,
                    reason: outcome.reason,
                    deploymentId: latest?.deploymentId ?? fallbackDeploymentId,
                } satisfies PreviewOperatorOutcome
            })
        }

        /**
         * One service's preview. Admission and the fork guard run before any
         * deployment; the row is written first so a later step failure has
         * somewhere to land.
         */
        private provisionService(
            connection: GitProviderConnectionSecrets,
            event: ParsedPullRequestEvent,
            service: LinkedServiceRow,
            existing: PullRequestPreviewRow | null,
            options: { force?: boolean } = {}
        ): Effect.Effect<
            PreviewLifecycleOutcome,
            unknown,
            | StoreRequirements
            | StatusRequirements
            | ProvisioningRequirements
            | GatewayRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const previewName = previewNameFor(
                    event.pullRequestNumber,
                    service.id
                )

                if (
                    !options.force &&
                    existing !== null &&
                    existing.lastDeliveryId === event.deliveryId
                ) {
                    return {
                        id: existing.id,
                        serviceId: service.id,
                        status: existing.status,
                        reason: 'duplicate_delivery',
                    } satisfies PreviewLifecycleOutcome
                }
                if (
                    !options.force &&
                    existing !== null &&
                    existing.headSha === event.headSha &&
                    (existing.status === 'ready' ||
                        existing.status === 'provisioning')
                ) {
                    yield* previews.touchDelivery(
                        existing.id,
                        event.deliveryId,
                        event.headSha,
                        event.headBranch,
                        event.baseBranch
                    )
                    return {
                        id: existing.id,
                        serviceId: service.id,
                        status: existing.status,
                        reason: 'no_change',
                    } satisfies PreviewLifecycleOutcome
                }

                const resolution = yield* this.policyResolution(service.id)
                const { policy, problems } = this.effectivePolicy(resolution)
                const ttlAt = previewPolicyTtlAt(policy, new Date())
                const { row } = yield* previews.upsert({
                    connectionId: connection.id,
                    provider: event.provider,
                    repositoryExternalId: event.repositoryExternalId,
                    repositoryFullName: event.repositoryFullName,
                    repositoryUrl: event.repositoryUrl,
                    pullRequestNumber: event.pullRequestNumber,
                    headSha: event.headSha,
                    headBranch: event.headBranch,
                    baseBranch: event.baseBranch,
                    baseSha: event.baseSha,
                    serviceId: service.id,
                    projectId: service.projectId,
                    previewName,
                    status: 'queued',
                    deliveryId: event.deliveryId,
                    ttlAt,
                })

                if (!policy.enabled) {
                    return yield* this.refusePreview(
                        row,
                        service.id,
                        event,
                        'previews_disabled'
                    )
                }
                if (problems.length > 0) {
                    return yield* this.refusePreview(
                        row,
                        service.id,
                        event,
                        problems[0] ?? 'preview_policy_invalid'
                    )
                }
                if (policy.triggers !== null && policy.triggers.length > 0) {
                    const triggerEvent =
                        PREVIEW_TRIGGER_EVENT_BY_ACTION[event.action] ??
                        'pr_updated'
                    const verdict = evaluatePreviewTriggerRules(
                        policy.triggers,
                        {
                            event: triggerEvent,
                            branch: event.headBranch,
                            baseBranch: event.baseBranch,
                            fork: event.isFork,
                            repo: event.repositoryFullName,
                            prNumber: event.pullRequestNumber,
                            commit: event.headSha,
                            action: 'create',
                        }
                    )
                    if (!verdict.matched) {
                        return yield* this.refusePreview(
                            row,
                            service.id,
                            event,
                            `preview_policy_trigger_not_matched: ${verdict.reason ?? 'no_rule'}`
                        )
                    }
                }

                const gateOption =
                    yield* Effect.serviceOption(PreviewAdmissionGate)
                if (Option.isSome(gateOption)) {
                    const decision = yield* gateOption.value
                        .evaluate({
                            policy,
                            preview: row,
                            service,
                            event,
                        })
                        .pipe(
                            Effect.catch((error) =>
                                Effect.succeed({
                                    decision: 'refuse' as const,
                                    reason: `preview_admission_failed: ${describeFailure(error)}`,
                                })
                            )
                        )
                    if (decision.decision === 'refuse') {
                        return yield* this.refusePreview(
                            row,
                            service.id,
                            event,
                            decision.reason
                        )
                    }
                    if (decision.decision === 'awaiting_approval') {
                        yield* previews.markProvisioning(row.id, {
                            status: 'queued',
                            detail: 'awaiting_approval',
                        })
                        yield* this.publish(row, 'queued', {
                            description: 'Preview awaiting approval',
                            targetUrl: null,
                            deliveryId: event.deliveryId,
                        })
                        return {
                            id: row.id,
                            serviceId: service.id,
                            status: 'queued',
                            reason: 'awaiting_approval',
                        } satisfies PreviewLifecycleOutcome
                    }
                }

                yield* this.publish(row, 'queued', {
                    description: 'Preview queued',
                    targetUrl: null,
                    deliveryId: event.deliveryId,
                })

                return yield* this.activatePreview(
                    row,
                    previewName,
                    service,
                    event,
                    policy
                ).pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            const detail = describeFailure(error)
                            yield* Effect.logError(
                                `Preview ${row.previewName} failed: ${detail}`
                            )
                            const failed = yield* previews.markProvisioning(
                                row.id,
                                { status: 'failed', detail }
                            )
                            yield* this.publish(failed ?? row, 'failure', {
                                description: `Preview failed: ${detail}`,
                                targetUrl: null,
                                deliveryId: event.deliveryId,
                            })
                            return {
                                id: row.id,
                                serviceId: service.id,
                                status: 'failed',
                                reason: detail,
                            } satisfies PreviewLifecycleOutcome
                        })
                    )
                )
            })
        }

        /**
         * Everything after the row exists: admission, the fork guard, the PR
         * deployment and the host/DNS provisioning. Failures propagate to the
         * caller, which settles the row and the check as failed.
         */
        private activatePreview(
            row: PullRequestPreviewRow,
            previewName: string,
            service: LinkedServiceRow,
            event: ParsedPullRequestEvent,
            policy: PreviewPolicy
        ): Effect.Effect<
            PreviewLifecycleOutcome,
            unknown,
            | StoreRequirements
            | StatusRequirements
            | ProvisioningRequirements
            | GatewayRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const provisioning = yield* PreviewProvisioningService
                const ttlAt =
                    row.ttlAt ?? previewPolicyTtlAt(policy, new Date())

                const admission = yield* provisioning.canProvisionPreview({
                    serviceId: service.id,
                    previewName,
                    prNumber: event.pullRequestNumber,
                    deliveryId: event.deliveryId,
                })
                if (!admission.allowed) {
                    const skipped = yield* previews.markSkipped(
                        row.id,
                        admission.reason
                    )
                    yield* this.publish(skipped ?? row, 'failure', {
                        description: `Preview not provisioned: ${admission.reason}`,
                        targetUrl: null,
                        deliveryId: event.deliveryId,
                    })
                    return {
                        id: row.id,
                        serviceId: service.id,
                        status: 'skipped',
                        reason: admission.reason,
                    } satisfies PreviewLifecycleOutcome
                }

                // DEPLOY-106: a fork's head is untrusted code. It gets no
                // deployment (and therefore no production secret) until the
                // project opts in; the refusal is on the row and the check.
                if (event.isFork) {
                    const skipped = yield* previews.markSkipped(
                        row.id,
                        'fork_preview_requires_opt_in'
                    )
                    yield* this.publish(skipped ?? row, 'failure', {
                        description:
                            'Preview not provisioned: a fork PR needs an explicit opt-in',
                        targetUrl: null,
                        deliveryId: event.deliveryId,
                    })
                    return {
                        id: row.id,
                        serviceId: service.id,
                        status: 'skipped',
                        reason: 'fork_preview_requires_opt_in',
                    } satisfies PreviewLifecycleOutcome
                }

                const gateway = yield* DeploymentTriggerGateway
                const triggered = yield* gateway.triggerDeployment({
                    serviceId: service.id,
                    repositoryUrl: event.repositoryUrl,
                    branch: pullRequestRef(
                        event.provider,
                        event.pullRequestNumber
                    ),
                    commitSha: event.headSha,
                    environment: PREVIEW_ENVIRONMENT,
                    deliveryId: event.deliveryId,
                    sourceType: event.provider,
                    ...(event.provider === 'gitlab'
                        ? { mergeRequestIid: event.pullRequestNumber }
                        : { pullRequestNumber: event.pullRequestNumber }),
                })
                const provisioningRow = yield* previews.markProvisioning(
                    row.id,
                    {
                        status: 'provisioning',
                        detail: null,
                        deploymentId: triggered.deploymentId,
                    }
                )
                yield* this.publish(provisioningRow ?? row, 'in_progress', {
                    description: 'Preview deploying',
                    targetUrl: null,
                    deliveryId: event.deliveryId,
                })

                const result = yield* provisioning.provisionPreview({
                    serviceId: service.id,
                    previewName,
                    branchName: event.headBranch,
                    prNumber: event.pullRequestNumber,
                    commitSha: event.headSha,
                    pullRequestUrl: event.pullRequestUrl,
                    deliveryId: event.deliveryId,
                    deploymentId: triggered.deploymentId,
                })
                const legacy =
                    yield* previews.findLegacyPreviewBySubdomain(previewName)
                const host = result.host
                const previewUrl = urlOfHost(host)
                const ready =
                    result.action === 'provisioned' &&
                    result.reason === 'preview_provisioned'
                const settled = yield* previews.markProvisioning(row.id, {
                    status: ready ? 'ready' : 'failed',
                    detail: ready ? null : result.reason,
                    deploymentId:
                        legacy?.deploymentId ?? triggered.deploymentId,
                    previewDomain: host,
                    previewUrl,
                    legacyPreviewId: legacy?.id ?? null,
                    ttlAt: legacy?.expiresAt ?? ttlAt,
                })
                yield* this.publish(
                    settled ?? row,
                    ready ? 'success' : 'failure',
                    {
                        description: ready
                            ? 'Preview ready'
                            : `Preview failed: ${result.reason}`,
                        targetUrl: previewUrl,
                        deliveryId: event.deliveryId,
                    }
                )
                return {
                    id: row.id,
                    serviceId: service.id,
                    status: ready ? 'ready' : 'failed',
                    reason: ready ? null : result.reason,
                } satisfies PreviewLifecycleOutcome
            })
        }

        /** Create/update/reopen: one outcome per linked service, failures isolated. */
        private createOrUpdate(
            connection: GitProviderConnectionSecrets,
            event: ParsedPullRequestEvent
        ): Effect.Effect<
            PreviewLifecycleOutcome[],
            unknown,
            PreviewLifecycleRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const services = yield* previews.findServicesByRepository(
                    event.provider,
                    event.repositoryUrl
                )
                if (services.length === 0) {
                    // Never invent a service for a repository nobody deployed:
                    // the delivery is acknowledged with no previews.
                    yield* Effect.logWarning(
                        `No service is linked to ${event.repositoryUrl}; PR #${String(
                            event.pullRequestNumber
                        )} delivery ${event.deliveryId} has no preview to manage`
                    )
                    return []
                }
                const existingRows = yield* previews.findByPullRequest(
                    connection.id,
                    event.repositoryFullName,
                    event.pullRequestNumber
                )
                const byService = new Map(
                    existingRows.map((row) => [row.serviceId, row])
                )

                const outcomes: PreviewLifecycleOutcome[] = []
                for (const service of services) {
                    const existing = byService.get(service.id) ?? null
                    const outcome = yield* this.provisionService(
                        connection,
                        event,
                        service,
                        existing
                    ).pipe(
                        Effect.catch((error) =>
                            Effect.gen({ self: this }, function* () {
                                const detail = describeFailure(error)
                                yield* Effect.logError(
                                    `Preview for service ${service.id} (PR #${String(
                                        event.pullRequestNumber
                                    )}) failed: ${detail}`
                                )
                                if (existing !== null) {
                                    const failed =
                                        yield* previews.markProvisioning(
                                            existing.id,
                                            {
                                                status: 'failed',
                                                detail,
                                            }
                                        )
                                    yield* this.publish(
                                        failed ?? existing,
                                        'failure',
                                        {
                                            description: `Preview failed: ${detail}`,
                                            targetUrl: null,
                                            deliveryId: event.deliveryId,
                                        }
                                    )
                                }
                                return {
                                    id: existing?.id ?? '',
                                    serviceId: service.id,
                                    status: 'failed',
                                    reason: detail,
                                } satisfies PreviewLifecycleOutcome
                            })
                        )
                    )
                    outcomes.push(outcome)
                }
                return outcomes
            })
        }

        /** Close/merge: destroy every service's preview of the PR. Idempotent. */
        private tearDownPullRequest(
            connection: GitProviderConnectionSecrets,
            event: ParsedPullRequestEvent
        ): Effect.Effect<
            PreviewLifecycleOutcome[],
            unknown,
            PreviewLifecycleRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const provisioning = yield* PreviewProvisioningService
                const rows = yield* previews.findByPullRequest(
                    connection.id,
                    event.repositoryFullName,
                    event.pullRequestNumber
                )
                const outcomes: PreviewLifecycleOutcome[] = []
                for (const row of rows) {
                    const outcome = yield* Effect.gen(
                        { self: this },
                        function* () {
                            if (row.lastDeliveryId === event.deliveryId) {
                                return {
                                    id: row.id,
                                    serviceId: row.serviceId,
                                    status: row.status,
                                    reason: 'duplicate_delivery',
                                } satisfies PreviewLifecycleOutcome
                            }
                            if (row.status === 'destroyed') {
                                return {
                                    id: row.id,
                                    serviceId: row.serviceId,
                                    status: 'destroyed',
                                    reason: 'already_destroyed',
                                } satisfies PreviewLifecycleOutcome
                            }
                            const resolution = yield* this.policyResolution(
                                row.serviceId
                            )
                            const { policy } = this.effectivePolicy(resolution)
                            if (
                                policy.triggers !== null &&
                                policy.triggers.length > 0
                            ) {
                                const verdict = evaluatePreviewTriggerRules(
                                    policy.triggers,
                                    {
                                        event:
                                            event.action === 'merged'
                                                ? 'pr_merged'
                                                : 'pr_closed',
                                        branch: event.headBranch,
                                        baseBranch: event.baseBranch,
                                        fork: event.isFork,
                                        repo: event.repositoryFullName,
                                        prNumber: event.pullRequestNumber,
                                        commit: event.headSha,
                                        action: 'destroy',
                                    }
                                )
                                if (!verdict.matched) {
                                    return {
                                        id: row.id,
                                        serviceId: row.serviceId,
                                        status: row.status,
                                        reason: 'preview_policy_trigger_not_matched',
                                    } satisfies PreviewLifecycleOutcome
                                }
                            }
                            yield* previews.markProvisioning(row.id, {
                                status: 'destroying',
                                detail: null,
                            })
                            const cleanup = yield* provisioning
                                .cleanupPreview({
                                    serviceId: row.serviceId,
                                    previewName: row.previewName,
                                    branchName: row.headBranch,
                                    prNumber: event.pullRequestNumber,
                                    trigger:
                                        event.action === 'merged'
                                            ? 'merge'
                                            : 'close',
                                    reason:
                                        event.action === 'merged'
                                            ? 'pull_request_merged'
                                            : 'pull_request_closed',
                                    deliveryId: event.deliveryId,
                                })
                                .pipe(
                                    Effect.catch((error) =>
                                        Effect.logWarning(
                                            `Preview cleanup failed for ${row.previewName}: ${describeFailure(error)}`
                                        ).pipe(
                                            Effect.as({
                                                resourceRemoved: false,
                                                reason: 'cleanup_failed',
                                            })
                                        )
                                    )
                                )
                            yield* previews.markDestroyed(row.id, {
                                detail: cleanup.reason,
                                resourceRemoved: cleanup.resourceRemoved,
                            })
                            yield* this.publishRemoval(row, event.deliveryId)
                            return {
                                id: row.id,
                                serviceId: row.serviceId,
                                status: 'destroyed',
                                reason: null,
                            } satisfies PreviewLifecycleOutcome
                        }
                    ).pipe(
                        Effect.catch((error) =>
                            Effect.gen({ self: this }, function* () {
                                const detail = describeFailure(error)
                                yield* Effect.logError(
                                    `Preview teardown failed for ${row.previewName}: ${detail}`
                                )
                                return {
                                    id: row.id,
                                    serviceId: row.serviceId,
                                    status: row.status,
                                    reason: detail,
                                } satisfies PreviewLifecycleOutcome
                            })
                        )
                    )
                    outcomes.push(outcome)
                }
                return outcomes
            })
        }

        /** A verified create/update/close event, applied to every linked service. */
        handleEvent(
            connection: GitProviderConnectionSecrets,
            event: ParsedPullRequestEvent
        ): ReturnType<PreviewLifecycleServiceShape['handleEvent']> {
            return Effect.gen({ self: this }, function* () {
                if (event.action === 'closed' || event.action === 'merged') {
                    return {
                        previews: yield* this.tearDownPullRequest(
                            connection,
                            event
                        ),
                    }
                }
                if (event.action === 'other') return { previews: [] }
                return {
                    previews: yield* this.createOrUpdate(connection, event),
                }
            })
        }

        /**
         * The webhook entry point: verify the signature against the provider's
         * connection candidates FIRST, then parse and apply. An unverified
         * delivery is a 401; an event this surface does not act on is a 200
         * with no previews.
         */
        handleVerifiedWebhook(
            provider: string,
            headers: GitProviderWebhookHeaderBag,
            rawBody: string | Buffer | undefined,
            body: unknown
        ): ReturnType<PreviewLifecycleServiceShape['handleVerifiedWebhook']> {
            return Effect.gen({ self: this }, function* () {
                const providerName = providerOf(provider)
                if (providerName === null) {
                    return yield* new FleetInvalid({
                        reason: `Unknown git provider '${provider}'`,
                    })
                }
                const connections = yield* GitProviderConnectionsStore
                const candidates =
                    yield* connections.listWebhookCandidates(providerName)
                const signature = yield* GitProviderSignatureService
                const candidate = yield* signature.verify({
                    provider: providerName,
                    headers,
                    rawBody,
                    candidates,
                })
                const connection = yield* connections.findById(candidate.id)
                if (connection === null) {
                    return yield* new FleetUnauthorized({
                        reason: 'The verified webhook connection no longer exists',
                    })
                }

                const event = parsePreviewEvent({
                    provider: providerName,
                    headers,
                    payload: body,
                })
                const action = previewEventKey(providerName, headers)
                if (event === null) {
                    return {
                        received: true,
                        deliveryId: previewDeliveryId(providerName, headers),
                        action,
                        previews: [],
                    } satisfies PreviewWebhookAck
                }
                // The signature named a connection; the payload must still be
                // a repository that connection covers before anything runs.
                const coverage = connectionCoversRepository(connection, event)
                if (!coverage.covered) {
                    return yield* new FleetUnauthorized({
                        reason: `The ${providerName} delivery is not for this connection: ${coverage.reason}`,
                    })
                }
                const handled = yield* this.handleEvent(connection, event)
                return {
                    received: true,
                    deliveryId: event.deliveryId,
                    action,
                    previews: handled.previews,
                } satisfies PreviewWebhookAck
            })
        }

        /**
         * Operator remove and the TTL sweep's one step. The same cleanup path
         * as a PR close; a row already gone is `alreadyGone`, never an error.
         */
        destroyPreview(
            id: string,
            reason: string
        ): ReturnType<PreviewLifecycleServiceShape['destroyPreview']> {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const provisioning = yield* PreviewProvisioningService
                const row = yield* previews.findById(id)
                if (row === null || row.status === 'destroyed') {
                    return {
                        id,
                        destroyed: false,
                        alreadyGone: true,
                        resourceRemoved: false,
                        status: 'destroyed',
                    } satisfies PreviewTeardownOutcome
                }

                yield* previews.markProvisioning(id, {
                    status: 'destroying',
                    detail: reason,
                })
                const cleanup = yield* provisioning.cleanupPreview({
                    serviceId: row.serviceId,
                    previewName: row.previewName,
                    branchName: row.headBranch,
                    prNumber: row.pullRequestNumber,
                    trigger: reason === 'ttl_expired' ? 'ttl_expired' : 'close',
                    reason,
                    deliveryId: `destroy-${id}`,
                })
                yield* previews.markDestroyed(id, {
                    detail: reason,
                    resourceRemoved: cleanup.resourceRemoved,
                })
                yield* this.publishRemoval(row, `destroy-${id}`)
                return {
                    id,
                    destroyed: true,
                    alreadyGone: false,
                    resourceRemoved: cleanup.resourceRemoved === true,
                    status: 'destroyed',
                } satisfies PreviewTeardownOutcome
            })
        }

        /** F05: retry a preview from its stored row (optionally as an approval resume). */
        retryPreview(
            id: string,
            _actorId: string,
            options?: { deliveryId?: string; reason?: string }
        ): Effect.Effect<
            PreviewOperatorOutcome,
            unknown,
            PreviewLifecycleRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const connections = yield* GitProviderConnectionsStore
                const row = yield* previews.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No pull-request preview '${id}'`,
                    })
                }
                if (row.status === 'destroyed' || row.status === 'destroying') {
                    return yield* new FleetConflict({
                        reason: 'preview_not_retryable',
                    })
                }
                const connection = yield* connections.findById(row.connectionId)
                if (connection === null) {
                    return yield* new FleetConflict({
                        reason: `git provider connection '${row.connectionId}' is not configured`,
                    })
                }
                const hasCredential = [
                    connection.privateKey,
                    connection.clientSecret,
                    connection.accessToken,
                ].some((value) => typeof value === 'string' && value.length > 0)
                if (!hasCredential) {
                    return yield* new FleetConflict({
                        reason: `git provider connection '${row.connectionId}' is not configured`,
                    })
                }
                const provider = providerOf(row.provider)
                if (provider === null) {
                    return yield* new FleetInvalid({
                        reason: `git provider '${row.provider}' is not supported`,
                    })
                }
                const services = yield* previews.findServicesByRepository(
                    provider,
                    row.repositoryUrl
                )
                const service =
                    services.find((entry) => entry.id === row.serviceId) ?? null
                if (service === null) {
                    return yield* new FleetNotFound({
                        reason: `No service '${row.serviceId}' is linked to repository '${row.repositoryUrl}'`,
                    })
                }
                const metadata =
                    row.metadata !== null && typeof row.metadata === 'object'
                        ? row.metadata
                        : {}
                const event: ParsedPullRequestEvent = {
                    provider,
                    action: 'synchronize',
                    repositoryFullName: row.repositoryFullName,
                    repositoryUrl: row.repositoryUrl,
                    repositoryExternalId: row.repositoryExternalId,
                    pullRequestNumber: row.pullRequestNumber,
                    headSha: row.headSha,
                    headBranch: row.headBranch,
                    baseBranch: row.baseBranch,
                    baseSha: row.baseSha,
                    pullRequestUrl:
                        typeof metadata.pullRequestUrl === 'string'
                            ? metadata.pullRequestUrl
                            : null,
                    isFork: metadata.isFork === true,
                    deliveryId:
                        options?.deliveryId ?? `operator-retry-${randomUUID()}`,
                }
                const outcome = yield* this.provisionService(
                    connection,
                    event,
                    service,
                    row,
                    { force: true }
                )
                return yield* this.operatorOutcome(
                    previews,
                    outcome,
                    row.deploymentId
                )
            })
        }

        /** F05: redeploy an existing preview regardless of head equality. */
        redeployPreview(
            id: string,
            actorId: string
        ): Effect.Effect<
            PreviewOperatorOutcome,
            unknown,
            PreviewLifecycleRequirements
        > {
            return this.retryPreview(id, actorId, {
                reason: 'operator_redeploy',
                deliveryId: `operator-redeploy-${randomUUID()}`,
            })
        }

        /** F05: resume a preview after its approval was granted. */
        resumePreviewAfterApproval(
            id: string,
            approvalId: string,
            actorId: string
        ): Effect.Effect<
            PreviewOperatorOutcome,
            unknown,
            PreviewLifecycleRequirements
        > {
            return this.retryPreview(id, actorId, {
                deliveryId: `approval-${approvalId}`,
                reason: 'approval',
            })
        }

        /** F05: trigger a preview by hand for a service and connection. */
        triggerPreview(
            input: PreviewTriggerInput
        ): Effect.Effect<
            PreviewOperatorOutcome,
            unknown,
            PreviewLifecycleRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previews = yield* PullRequestPreviewsStore
                const connections = yield* GitProviderConnectionsStore
                const connection = yield* connections.findById(
                    input.connectionId
                )
                if (connection === null) {
                    return yield* new FleetConflict({
                        reason: `git provider connection '${input.connectionId}' is not configured`,
                    })
                }
                const provider = providerOf(connection.provider)
                if (provider === null) {
                    return yield* new FleetInvalid({
                        reason: `git provider '${connection.provider}' is not supported`,
                    })
                }
                const lookup = previews as unknown as {
                    findServiceById?: (
                        serviceId: string
                    ) => Effect.Effect<LinkedServiceRow | null, unknown>
                }
                const service =
                    typeof lookup.findServiceById === 'function'
                        ? yield* lookup.findServiceById(input.serviceId)
                        : null
                if (service === null) {
                    return yield* new FleetNotFound({
                        reason: `No service '${input.serviceId}' for preview trigger`,
                    })
                }
                const segments = service.repositoryUrl
                    .replace(/\.git$/, '')
                    .split('/')
                    .filter((segment) => segment.length > 0)
                const repositoryFullName =
                    segments.length >= 2
                        ? segments.slice(-2).join('/')
                        : service.name
                const event: ParsedPullRequestEvent = {
                    provider,
                    action: 'opened',
                    repositoryFullName,
                    repositoryUrl: service.repositoryUrl,
                    repositoryExternalId: null,
                    pullRequestNumber: input.pullRequestNumber,
                    headSha: input.headSha,
                    headBranch: input.headBranch,
                    baseBranch: input.baseBranch,
                    baseSha: null,
                    pullRequestUrl: input.pullRequestUrl ?? null,
                    isFork: false,
                    deliveryId: `operator-trigger-${randomUUID()}`,
                }
                const coverage = connectionCoversRepository(connection, event)
                if (!coverage.covered) {
                    return yield* new FleetUnauthorized({
                        reason: `git provider connection '${connection.id}' does not cover repository '${service.repositoryUrl}': ${coverage.reason ?? 'not covered'}`,
                    })
                }
                const rows = yield* previews.findByPullRequest(
                    connection.id,
                    event.repositoryFullName,
                    event.pullRequestNumber
                )
                const existing =
                    rows.find((entry) => entry.serviceId === service.id) ?? null
                const outcome = yield* this.provisionService(
                    connection,
                    event,
                    service,
                    existing
                )
                return yield* this.operatorOutcome(
                    previews,
                    outcome,
                    existing?.deploymentId ?? null
                )
            })
        }

        /** F05: extend a live preview's TTL (1..2160 hours). */
        extendPreview(
            id: string,
            hours: number
        ): Effect.Effect<
            PreviewExtendOutcome,
            unknown,
            PreviewLifecycleRequirements
        > {
            return Effect.gen(function* () {
                if (!Number.isInteger(hours) || hours < 1 || hours > 2160) {
                    return yield* new FleetInvalid({
                        reason: 'Preview extension must be between 1 and 2160 hours',
                    })
                }
                const previews = yield* PullRequestPreviewsStore
                const row = yield* previews.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No pull-request preview '${id}'`,
                    })
                }
                if (
                    row.status === 'destroyed' ||
                    row.status === 'destroying' ||
                    row.status === 'skipped'
                ) {
                    return yield* new FleetConflict({
                        reason: 'preview_not_extendable',
                    })
                }
                const previousTtlAt = row.ttlAt?.toISOString() ?? null
                const now = new Date()
                const base =
                    row.ttlAt !== null && row.ttlAt.getTime() > now.getTime()
                        ? row.ttlAt
                        : now
                const ttlAt = new Date(base.getTime() + hours * 3_600_000)
                const updated = yield* previews.markProvisioning(id, {
                    status: row.status,
                    detail: row.statusDetail ?? null,
                    ttlAt,
                })
                if (updated === null) {
                    return yield* new FleetNotFound({
                        reason: `No pull-request preview '${id}'`,
                    })
                }
                return {
                    id,
                    ttlAt: updated.ttlAt?.toISOString() ?? null,
                    previousTtlAt,
                    extendedHours: hours,
                } satisfies PreviewExtendOutcome
            })
        }
    }
}

export type PreviewLifecycleServiceShape = {
    readonly handleEvent: (
        connection: GitProviderConnectionSecrets,
        event: ParsedPullRequestEvent
    ) => Effect.Effect<
        { previews: PreviewLifecycleOutcome[] },
        unknown,
        PreviewLifecycleRequirements
    >
    readonly handleVerifiedWebhook: (
        provider: string,
        headers: GitProviderWebhookHeaderBag,
        rawBody: string | Buffer | undefined,
        body: unknown
    ) => Effect.Effect<PreviewWebhookAck, unknown, PreviewLifecycleRequirements>
    readonly destroyPreview: (
        id: string,
        reason: string
    ) => Effect.Effect<
        PreviewTeardownOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
    readonly retryPreview: (
        id: string,
        actorId: string,
        options?: { deliveryId?: string; reason?: string }
    ) => Effect.Effect<
        PreviewOperatorOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
    readonly redeployPreview: (
        id: string,
        actorId: string
    ) => Effect.Effect<
        PreviewOperatorOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
    readonly resumePreviewAfterApproval: (
        id: string,
        approvalId: string,
        actorId: string
    ) => Effect.Effect<
        PreviewOperatorOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
    readonly triggerPreview: (
        input: PreviewTriggerInput
    ) => Effect.Effect<
        PreviewOperatorOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
    readonly extendPreview: (
        id: string,
        hours: number
    ) => Effect.Effect<
        PreviewExtendOutcome,
        unknown,
        PreviewLifecycleRequirements
    >
}
