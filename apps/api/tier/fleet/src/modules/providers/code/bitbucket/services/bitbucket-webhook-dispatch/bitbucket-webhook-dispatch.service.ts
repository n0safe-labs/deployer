import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PreviewCleanupPolicy,
    PreviewNaming,
} from '@/core/ports/preview-policy.port'

import { PreviewLifecycleEventService } from '../../../github/events/preview-lifecycle-event.service'
import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../../../github/repositories/preview-environment.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../../../github/services/deployment-trigger/deployment-trigger.gateway'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../../../github/services/preview-provisioning/preview-provisioning.service'
import {
    BitbucketPreviewReporter,
    type BitbucketPreviewOutcome,
    type BitbucketPreviewReporterShape,
} from '../bitbucket-preview-reporter/bitbucket-preview-reporter.service'

/** The actions the preview lifecycle orchestrates. Others are acknowledged without side effects. */
export type BitbucketPrAction = 'open' | 'update' | 'close' | 'merge'

export type BitbucketPullRequestEvent = {
    action: BitbucketPrAction
    /** The target repository's web URL, the link between the delivery and the services that clone it. */
    repositoryUrl: string
    /** The repository-scoped pull request id. */
    pullRequestId: number
    title: string
    sourceBranch: string
    targetBranch: string
    /** `pullrequest.source.commit.hash`; the PR head the preview must build. */
    commitSha: string
    /** The pull request page, stored on the preview row for the console link. */
    pullRequestUrl: string | null
    serviceId: string
    deliveryId: string
}

export type PreviewDispatchResult = {
    action: 'created' | 'updated' | 'cleaned' | 'skipped'
    reason: string
    previewName?: string
    resolvedUrl?: string
    /** The deployment this event queued, so the caller can report it. */
    deploymentId?: string
}

/**
 * What the naming step reads. `PreviewNaming` is a pure policy (its members are synchronous), so it
 * declares no requirement of its own and the tag alone is the whole channel.
 */
type NamingRequirements = PreviewNaming

/** What the audit step reads: the lifecycle bus (no requirement of its own). */
type LifecycleRequirements = PreviewLifecycleEventService

/**
 * Written as a distribute-over-members helper rather than `RequirementsOf<Shape>`: a shape whose
 * members are themselves unions collapses `RequirementsOf` and silently loses collaborators.
 */
type RequirementsOfShape<S> = {
    [K in keyof S]: S[K] extends (...args: never[]) => infer E
        ? E extends Effect.Effect<unknown, unknown, infer R>
            ? R
            : never
        : never
}[keyof S]

type ProvisioningRequirements =
    | PreviewProvisioningService
    | RequirementsOfShape<PreviewProvisioningServiceShape>

type StoreRequirements =
    PreviewEnvironmentStore | RequirementsOfShape<PreviewEnvironmentStoreShape>

type GatewayRequirements =
    | DeploymentTriggerGateway
    | RequirementsOfShape<DeploymentTriggerGatewayShape>

/** The reporter's own collaborators (the Bitbucket account store / fleet database). */
type ReporterRequirements =
    | BitbucketPreviewReporter
    | RequirementsOfShape<BitbucketPreviewReporterShape>

/** The preview name and URL a pull request resolves to. */
type PreviewNamingPair = {
    readonly previewName: string
    readonly resolvedUrl: string
}

/** What the pull request's comment / commit status should say about this dispatch. */
type PreviewFeedback = {
    readonly outcome: BitbucketPreviewOutcome
    readonly description: string
    readonly previewUrl?: string | null
}

/**
 * Bitbucket's pull request head is fetchable as `refs/pull-requests/<id>/from`.
 * The commit hash is carried too, so the checkout is exact even if the ref
 * moves between the webhook and the clone.
 */
export function bitbucketPullRequestRef(pullRequestId: number): string {
    return `refs/pull-requests/${String(pullRequestId)}/from`
}

/** The source checkout the deployment gateway must queue for a Bitbucket PR. */
type BitbucketTriggerInput = {
    serviceId: string
    repositoryUrl: string
    branch: string
    commitSha: string
    environment: string
    deliveryId: string
    sourceType: 'bitbucket'
}

/**
 * The Bitbucket pull-request lifecycle. It reuses the same preview naming,
 * admission, row, route/DNS provisioning and runtime teardown the GitHub and
 * GitLab dispatchers use; only the provider-specific event parsing and the PR
 * ref live here.
 *
 * The deployment is a SINGLE-SERVICE trigger with an explicit
 * `refs/pull-requests/<id>/from` ref. The runtime's Bitbucket checkout resolves
 * that ref and the account credential for the repository; the preview row
 * records the deployment so close/merge teardown releases exactly what the PR
 * created.
 */
export type BitbucketWebhookDispatchServiceShape = {
    readonly dispatchPullRequest: (
        event: BitbucketPullRequestEvent
    ) => Effect.Effect<
        PreviewDispatchResult,
        unknown,
        | NamingRequirements
        | LifecycleRequirements
        | PreviewCleanupPolicy
        | DomainRouting
        | ProvisioningRequirements
        | StoreRequirements
        | GatewayRequirements
        | ReporterRequirements
    >
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class BitbucketWebhookDispatchService extends Context.Service<
    BitbucketWebhookDispatchService,
    BitbucketWebhookDispatchServiceShape
>()('fleet/BitbucketWebhookDispatchService') {
    static readonly live = class BitbucketWebhookDispatchServiceImpl implements BitbucketWebhookDispatchServiceShape {
        /**
         * Resolve the preview name/host exactly like the GitHub/GitLab dispatchers: the service's
         * primary domain mapping names the zone, and `PreviewNaming` owns the `pr-<id>` derivation.
         */
        private previewNamingFor(input: {
            serviceId: string
            branchName: string
            pullRequestId: number
            commitSha: string
        }): Effect.Effect<
            PreviewNamingPair,
            unknown,
            | NamingRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
        > {
            return Effect.gen(function* () {
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(input.serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                // A preview answers one label under the SHARED zone: whenever the service's
                // domain is itself a subdomain, the wildcard certificate lives one zone up.
                const base = (domain: string): string => {
                    const labels = domain.split('.').filter(Boolean)
                    return labels.length > 2
                        ? labels.slice(1).join('.')
                        : domain
                }
                const previewDomain =
                    primary?.domain === undefined ? null : base(primary.domain)
                const urlPattern =
                    previewDomain === null
                        ? 'preview-pr-{{pr_number}}'
                        : `preview-pr-{{pr_number}}.${previewDomain}`

                const naming = yield* PreviewNaming
                return yield* naming.buildPreviewName({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.pullRequestId,
                    commitSha: input.commitSha,
                    urlPattern,
                    namingStrategy: 'pr',
                })
            })
        }

        /**
         * Report the PR outcome without ever failing the dispatch: a Bitbucket API hiccup is a
         * warning, not a webhook error. The reporter itself resolves the account/credential.
         */
        private reportPreview(
            event: BitbucketPullRequestEvent,
            feedback: PreviewFeedback
        ): Effect.Effect<void, never, ReporterRequirements> {
            return Effect.gen({ self: this }, function* () {
                const reporter = yield* BitbucketPreviewReporter
                yield* recover(
                    reporter.report({
                        repositoryUrl: event.repositoryUrl,
                        pullRequestId: event.pullRequestId,
                        commitSha: event.commitSha,
                        outcome: feedback.outcome,
                        sourceBranch: event.sourceBranch,
                        description: feedback.description,
                        previewUrl: feedback.previewUrl ?? null,
                    }),
                    (error) =>
                        Effect.logWarning(
                            `Bitbucket preview report failed for PR #${String(
                                event.pullRequestId
                            )}: ${describeFailure(error)}`
                        )
                )
            })
        }

        private handleOpenedOrUpdated(
            event: BitbucketPullRequestEvent
        ): Effect.Effect<
            PreviewDispatchResult,
            unknown,
            | NamingRequirements
            | LifecycleRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
            | ProvisioningRequirements
            | GatewayRequirements
            | ReporterRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const previewNaming = yield* this.previewNamingFor({
                    serviceId: event.serviceId,
                    branchName: event.sourceBranch,
                    pullRequestId: event.pullRequestId,
                    commitSha: event.commitSha,
                })
                const isCreate = event.action === 'open'
                const timestamp = new Date().toISOString()
                const lifecycle = yield* PreviewLifecycleEventService
                const provisioning = yield* PreviewProvisioningService

                // The project's preview quota decides BEFORE a deployment or DNS
                // record exists. A refused preview leaves nothing behind.
                const admission = yield* provisioning.canProvisionPreview({
                    serviceId: event.serviceId,
                    previewName: previewNaming.previewName,
                    prNumber: event.pullRequestId,
                    deliveryId: event.deliveryId,
                })
                if (!admission.allowed) {
                    yield* Effect.logWarning(
                        `Bitbucket preview ${previewNaming.previewName} refused: ${admission.reason} (service=${event.serviceId})`
                    )
                    return {
                        action: 'skipped',
                        reason: admission.reason,
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                if (isCreate) {
                    yield* lifecycle.emitEffect(
                        'previewCreated',
                        { serviceId: event.serviceId },
                        {
                            serviceId: event.serviceId,
                            previewName: previewNaming.previewName,
                            resolvedUrl: previewNaming.resolvedUrl,
                            branchName: event.sourceBranch,
                            prNumber: event.pullRequestId,
                            commitSha: event.commitSha,
                            previewTemplateId: null,
                            deliveryId: event.deliveryId,
                            timestamp,
                        }
                    )
                } else {
                    yield* lifecycle.emitEffect(
                        'previewUpdated',
                        { serviceId: event.serviceId },
                        {
                            serviceId: event.serviceId,
                            previewName: previewNaming.previewName,
                            resolvedUrl: previewNaming.resolvedUrl,
                            branchName: event.sourceBranch,
                            prNumber: event.pullRequestId,
                            commitSha: event.commitSha,
                            deliveryId: event.deliveryId,
                            timestamp,
                        }
                    )
                }

                // The PR head, not the saved branch. `mergeRequestIid` is the field the
                // gateway/runtime vocabulary already uses for provider-scoped PR refs;
                // Bitbucket reuses it for `refs/pull-requests/<id>/...`.
                const gateway = yield* DeploymentTriggerGateway
                const triggerInput: BitbucketTriggerInput = {
                    serviceId: event.serviceId,
                    repositoryUrl: event.repositoryUrl,
                    branch: bitbucketPullRequestRef(event.pullRequestId),
                    commitSha: event.commitSha,
                    environment: 'preview',
                    deliveryId: event.deliveryId,
                    sourceType: 'bitbucket',
                }
                const deployed: {
                    deploymentId: string
                    status: string
                } | null = yield* gateway
                    .triggerDeployment(triggerInput)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Bitbucket preview deployment failed for PR #${String(event.pullRequestId)}: ${describeFailure(error)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (deployed === null) {
                    yield* this.reportPreview(event, {
                        outcome: 'failed',
                        description: 'Preview deployment could not be started',
                    })
                    return {
                        action: 'skipped',
                        reason: 'pr_preview_deploy_failed',
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                const queued = yield* provisioning.enqueuePreview({
                    serviceId: event.serviceId,
                    previewName: previewNaming.previewName,
                    branchName: event.sourceBranch,
                    prNumber: event.pullRequestId,
                    commitSha: event.commitSha,
                    pullRequestUrl: event.pullRequestUrl,
                    deliveryId: event.deliveryId,
                    deploymentId: deployed.deploymentId,
                })
                if (!queued.accepted) {
                    // The quota filled between admission and the queue: do not leave the
                    // deployment this PR just made behind.
                    yield* recover(
                        gateway.teardownPreview(deployed.deploymentId),
                        (error) =>
                            Effect.logWarning(
                                `Refused Bitbucket preview deployment not released: ${describeFailure(error)}`
                            )
                    )
                    yield* this.reportPreview(event, {
                        outcome: 'failed',
                        description: `Preview queue refused (${queued.reason})`,
                    })
                    return {
                        action: 'skipped',
                        reason: queued.reason,
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                yield* this.reportPreview(event, {
                    outcome: 'success',
                    description: isCreate
                        ? 'Preview created'
                        : 'Preview updated',
                    previewUrl: previewNaming.resolvedUrl,
                })
                return {
                    action: isCreate ? 'created' : 'updated',
                    reason: isCreate ? 'pr_opened' : 'pr_updated',
                    previewName: previewNaming.previewName,
                    resolvedUrl: previewNaming.resolvedUrl,
                    deploymentId: deployed.deploymentId,
                } satisfies PreviewDispatchResult
            })
        }

        private handleClosed(
            event: BitbucketPullRequestEvent
        ): Effect.Effect<
            PreviewDispatchResult,
            unknown,
            | NamingRequirements
            | LifecycleRequirements
            | PreviewCleanupPolicy
            | DomainRouting
            | ProvisioningRequirements
            | StoreRequirements
            | GatewayRequirements
            | ReporterRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const trigger = event.action === 'merge' ? 'merge' : 'close'
                const store = yield* PreviewEnvironmentStore
                const policy = yield* store.findPolicyForService(
                    event.serviceId
                )
                const cleanupPolicy = yield* PreviewCleanupPolicy
                const decision = cleanupPolicy.shouldCleanup(trigger, {
                    autoDeleteOnMerge: true,
                    autoDeleteOnClose: true,
                    ttlHours: policy.ttlHours,
                })
                if (!decision.cleanup) {
                    return {
                        action: 'skipped',
                        reason: decision.reason,
                    } satisfies PreviewDispatchResult
                }

                // Resolve the SAME name the create path used, so cleanup addresses the row,
                // route and DNS record the preview actually got.
                const previewNaming = yield* this.previewNamingFor({
                    serviceId: event.serviceId,
                    branchName: event.sourceBranch,
                    pullRequestId: event.pullRequestId,
                    commitSha: event.commitSha,
                })
                const lifecycle = yield* PreviewLifecycleEventService
                yield* lifecycle.emitEffect(
                    'previewCleaned',
                    { serviceId: event.serviceId },
                    {
                        serviceId: event.serviceId,
                        previewName: previewNaming.previewName,
                        trigger,
                        reason: decision.reason,
                        deliveryId: event.deliveryId,
                        timestamp: new Date().toISOString(),
                    }
                )
                yield* Effect.logInfo(
                    `Bitbucket preview cleaned: ${previewNaming.previewName} trigger=${trigger} reason=${decision.reason} (service=${event.serviceId})`
                )

                // Same teardown as GitHub/GitLab: deactivate the route, remove DNS and stop
                // the runner resource recorded on the row (the deployment this PR created).
                const provisioning = yield* PreviewProvisioningService
                yield* Effect.forkDetach(
                    recover(
                        provisioning.cleanupPreview({
                            serviceId: event.serviceId,
                            previewName: previewNaming.previewName,
                            branchName: event.sourceBranch,
                            prNumber: event.pullRequestId,
                            trigger,
                            reason: decision.reason,
                            deliveryId: event.deliveryId,
                        }),
                        (error) =>
                            Effect.logWarning(
                                `Bitbucket preview cleanup failed for ${previewNaming.previewName}: ${describeFailure(error)}`
                            )
                    )
                )

                // The note is edited in place; a closed/merged PR needs no new commit status.
                yield* this.reportPreview(event, {
                    outcome: 'removed',
                    description: `Preview removed (${trigger})`,
                })

                return {
                    action: 'cleaned',
                    reason: decision.reason,
                    previewName: previewNaming.previewName,
                } satisfies PreviewDispatchResult
            })
        }

        dispatchPullRequest(
            event: BitbucketPullRequestEvent
        ): ReturnType<
            BitbucketWebhookDispatchServiceShape['dispatchPullRequest']
        > {
            return Effect.gen({ self: this }, function* () {
                if (event.action === 'close' || event.action === 'merge') {
                    return yield* this.handleClosed(event)
                }
                return yield* this.handleOpenedOrUpdated(event)
            })
        }
    }
}
