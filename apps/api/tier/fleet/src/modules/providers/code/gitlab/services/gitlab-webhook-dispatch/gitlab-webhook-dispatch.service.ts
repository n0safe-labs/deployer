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
    GitlabPreviewReporter,
    type GitlabPreviewOutcome,
    type GitlabPreviewReporterShape,
} from '../gitlab-preview-reporter/gitlab-preview-reporter.service'

/** The actions the preview lifecycle orchestrates. Others are acknowledged without side effects. */
export type GitlabMrAction = 'open' | 'update' | 'reopen' | 'close' | 'merge'

export type GitlabMergeRequestEvent = {
    action: GitlabMrAction
    /** The project's web URL, the link between the delivery and the services that clone it. */
    repositoryUrl: string
    /** The project-scoped merge request number (`object_attributes.iid`). */
    iid: number
    title: string
    sourceBranch: string
    targetBranch: string
    /** `object_attributes.last_commit.id`; the MR head the preview must build. */
    commitSha: string
    /** The merge request page, stored on the preview row for the console link. */
    mergeRequestUrl: string | null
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

/** The reporter's own collaborators (the GitLab account store / fleet database). */
type ReporterRequirements =
    GitlabPreviewReporter | RequirementsOfShape<GitlabPreviewReporterShape>

/** The preview name and URL a merge request resolves to. */
type PreviewNamingPair = {
    readonly previewName: string
    readonly resolvedUrl: string
}

/** What the merge request's note / commit status should say about this dispatch. */
type PreviewFeedback = {
    readonly outcome: GitlabPreviewOutcome
    readonly description: string
    readonly previewUrl?: string | null
}

/**
 * The GitLab merge-request lifecycle. It reuses the same preview naming, admission, row, route/DNS
 * provisioning and runtime teardown the GitHub dispatcher uses; only the provider-specific event
 * parsing and the MR ref live here.
 *
 * The preview deployment is a SINGLE-SERVICE trigger with an explicit
 * `refs/merge-requests/<iid>/head` ref, not the default branch. The runtime already resolves that
 * ref for GitLab (`GitlabSourceProviderService`), and the preview row records the deployment so
 * close/merge teardown releases exactly what the MR created.
 */
export type GitlabWebhookDispatchServiceShape = {
    readonly dispatchMergeRequest: (
        event: GitlabMergeRequestEvent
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
export class GitlabWebhookDispatchService extends Context.Service<
    GitlabWebhookDispatchService,
    GitlabWebhookDispatchServiceShape
>()('fleet/GitlabWebhookDispatchService') {
    static readonly live = class GitlabWebhookDispatchServiceImpl implements GitlabWebhookDispatchServiceShape {
        /**
         * Resolve the preview name/host exactly like the GitHub dispatcher: the service's primary
         * domain mapping names the zone, and `PreviewNaming` owns the `pr-<iid>` derivation.
         */
        private previewNamingFor(input: {
            serviceId: string
            branchName: string
            iid: number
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
                    prNumber: input.iid,
                    commitSha: input.commitSha,
                    urlPattern,
                    namingStrategy: 'pr',
                })
            })
        }

        /**
         * Report the MR outcome without ever failing the dispatch: a GitLab API hiccup is a
         * warning, not a webhook error. The reporter itself resolves the account/token.
         */
        private reportPreview(
            event: GitlabMergeRequestEvent,
            feedback: PreviewFeedback
        ): Effect.Effect<void, never, ReporterRequirements> {
            return Effect.gen({ self: this }, function* () {
                const reporter = yield* GitlabPreviewReporter
                yield* recover(
                    reporter.report({
                        projectUrl: event.repositoryUrl,
                        iid: event.iid,
                        commitSha: event.commitSha,
                        outcome: feedback.outcome,
                        description: feedback.description,
                        previewUrl: feedback.previewUrl ?? null,
                    }),
                    (error) =>
                        Effect.logWarning(
                            `GitLab preview report failed for MR !${String(
                                event.iid
                            )}: ${describeFailure(error)}`
                        )
                )
            })
        }

        private handleOpenedOrUpdated(
            event: GitlabMergeRequestEvent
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
                    iid: event.iid,
                    commitSha: event.commitSha,
                })
                const isCreate = event.action === 'open'
                const timestamp = new Date().toISOString()
                const lifecycle = yield* PreviewLifecycleEventService
                const provisioning = yield* PreviewProvisioningService

                // DEPLOY-108: the project's preview quota decides BEFORE a deployment or DNS
                // record exists. A refused preview leaves nothing behind.
                const admission = yield* provisioning.canProvisionPreview({
                    serviceId: event.serviceId,
                    previewName: previewNaming.previewName,
                    prNumber: event.iid,
                    deliveryId: event.deliveryId,
                })
                if (!admission.allowed) {
                    yield* Effect.logWarning(
                        `GitLab preview ${previewNaming.previewName} refused: ${admission.reason} (service=${event.serviceId})`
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
                            prNumber: event.iid,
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
                            prNumber: event.iid,
                            commitSha: event.commitSha,
                            deliveryId: event.deliveryId,
                            timestamp,
                        }
                    )
                }

                // The MR head, not the saved branch. `mergeRequestIid` is carried too so the
                // runtime checkout can fall back to the MR ref if `branch` is ever omitted.
                const gateway = yield* DeploymentTriggerGateway
                const deployed: {
                    deploymentId: string
                    status: string
                } | null = yield* gateway
                    .triggerDeployment({
                        serviceId: event.serviceId,
                        repositoryUrl: event.repositoryUrl,
                        branch: `refs/merge-requests/${String(event.iid)}/head`,
                        commitSha: event.commitSha,
                        environment: 'preview',
                        deliveryId: event.deliveryId,
                        sourceType: 'gitlab',
                        mergeRequestIid: event.iid,
                    })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `GitLab preview deployment failed for MR !${String(event.iid)}: ${describeFailure(error)}`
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
                        reason: 'mr_preview_deploy_failed',
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                const queued = yield* provisioning.enqueuePreview({
                    serviceId: event.serviceId,
                    previewName: previewNaming.previewName,
                    branchName: event.sourceBranch,
                    prNumber: event.iid,
                    commitSha: event.commitSha,
                    pullRequestUrl: event.mergeRequestUrl,
                    deliveryId: event.deliveryId,
                    deploymentId: deployed.deploymentId,
                })
                if (!queued.accepted) {
                    // The quota filled between admission and the queue: do not leave the
                    // deployment this MR just made behind.
                    yield* recover(
                        gateway.teardownPreview(deployed.deploymentId),
                        (error) =>
                            Effect.logWarning(
                                `Refused GitLab preview deployment not released: ${describeFailure(error)}`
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
                    reason: isCreate ? 'mr_opened' : 'mr_updated',
                    previewName: previewNaming.previewName,
                    resolvedUrl: previewNaming.resolvedUrl,
                    deploymentId: deployed.deploymentId,
                } satisfies PreviewDispatchResult
            })
        }

        private handleClosed(
            event: GitlabMergeRequestEvent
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
                    iid: event.iid,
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
                    `GitLab preview cleaned: ${previewNaming.previewName} trigger=${trigger} reason=${decision.reason} (service=${event.serviceId})`
                )

                // Same teardown as GitHub: deactivate the route, remove DNS and stop the
                // runner resource recorded on the row (the deployment this MR created).
                const provisioning = yield* PreviewProvisioningService
                yield* Effect.forkDetach(
                    recover(
                        provisioning.cleanupPreview({
                            serviceId: event.serviceId,
                            previewName: previewNaming.previewName,
                            branchName: event.sourceBranch,
                            prNumber: event.iid,
                            trigger,
                            reason: decision.reason,
                            deliveryId: event.deliveryId,
                        }),
                        (error) =>
                            Effect.logWarning(
                                `GitLab preview cleanup failed for ${previewNaming.previewName}: ${describeFailure(error)}`
                            )
                    )
                )

                // The note is edited in place; a closed/merged MR needs no new commit status.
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

        dispatchMergeRequest(
            event: GitlabMergeRequestEvent
        ): ReturnType<
            GitlabWebhookDispatchServiceShape['dispatchMergeRequest']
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
