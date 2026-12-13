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
import { buildPreviewRunPlan } from '@/modules/previews/preview-run-plan'

import { PreviewLifecycleEventService } from '../../events/preview-lifecycle-event.service'
import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../../repositories/preview-environment.repository'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'
import {
    GithubDeploymentRuleService,
    type GithubDeploymentRuleServiceShape,
} from '../github-deployment-rule/github-deployment-rule.service'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'

export type GithubPrAction = 'opened' | 'synchronize' | 'reopened' | 'closed'

export type GithubPrEvent = {
    action: GithubPrAction
    /** Project scope for rule evaluation, resolved from the linked service. */
    projectId?: string
    prNumber: number
    branchName: string
    commitSha: string
    merged: boolean
    serviceId: string
    previewTemplateId?: string | null
    previewUrlPattern?: string | null
    deliveryId: string
    /** The verified webhook body: what the single-service trigger reads when no plan can be built. */
    payload?: unknown
    /**
     * DEPLOY-106: the PR head lives in a fork, read from the verified body. A fork run
     * builds only when the project opted in and never receives the service's environment.
     */
    isFork?: boolean
}

export type GithubPushEvent = {
    branchName: string
    commitSha: string
    serviceId: string
    deliveryId: string
}

export type PreviewDispatchResult = {
    action: 'created' | 'updated' | 'cleaned' | 'skipped'
    reason: string
    previewName?: string
    resolvedUrl?: string
    /** PROJ-164: the preview RUN the PR deployed, when it deployed one. */
    runId?: string
}

/**
 * DEPLOY-106: is this verified pull-request body a fork's? GitHub sends
 * `pull_request.head.repo.fork`; an absent body is not classified as a fork here (the
 * runtime PR trigger source is conservative), so a caller that omits it keeps today's
 * behaviour while the webhook path always supplies the real answer.
 */
function isForkPullRequestPayload(payload: unknown): boolean {
    if (payload === null || typeof payload !== 'object') return false
    const pullRequest = (
        payload as {
            pull_request?: {
                head?: { repo?: { fork?: unknown } | null } | null
            } | null
        }
    ).pull_request
    return pullRequest?.head?.repo?.fork === true
}

/**
 * What the naming step reads. `PreviewNaming` is a pure policy (its members are synchronous), so it
 * declares no requirement of its own and the tag alone is the whole channel.
 */
type NamingRequirements = PreviewNaming

/** What the audit step reads: the lifecycle bus (no requirement of its own). */
type LifecycleRequirements = PreviewLifecycleEventService

/**
 * What provisioning a preview reads, backgrounded after the answer.
 *
 * Written as a distribute-over-members helper rather than `RequirementsOf<Shape>`:
 * `RequirementsOf` reads `T[K]` once across a union, so a shape whose members are themselves unions
 * (as this one's are) collapses and the collaborators silently disappear from the channel.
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

/** What reading the project's preview policy reads: the preview store and what it reads in turn. */
type StoreRequirements =
    PreviewEnvironmentStore | RequirementsOfShape<PreviewEnvironmentStoreShape>

/** The preview name and URL a pull request resolves to. */
type PreviewNamingPair = {
    readonly previewName: string
    readonly resolvedUrl: string
}

/**
 * What deploying a PR as a preview RUN reads: the stored dependency graph and the runtime relay.
 *
 * Split out because both are new collaborators here; the plan itself is a pure function
 * (`buildPreviewRunPlan`), so only the DATA and the CALL appear in the channel.
 */
type PreviewRunRequirements =
    | PreviewEnvironmentStore
    | RequirementsOfShape<PreviewEnvironmentStoreShape>
    | DeploymentTriggerGateway
    | RequirementsOfShape<DeploymentTriggerGatewayShape>

/**
 * The PR event dispatch. Rules are consulted first (they can skip the event entirely); a closed
 * PR cleans up, anything else creates or updates the preview and provisions it in the background.
 */
export type GithubWebhookDispatchServiceShape = {
    readonly dispatchPrEvent: (
        event: GithubPrEvent
    ) => Effect.Effect<
        PreviewDispatchResult,
        unknown,
        | GithubDeploymentRuleService
        | RequirementsOfShape<GithubDeploymentRuleServiceShape>
        | NamingRequirements
        | LifecycleRequirements
        | PreviewCleanupPolicy
        | DomainRouting
        | RequirementsOfShape<DomainRoutingShape>
        | ProvisioningRequirements
        | PreviewRunRequirements
    >
    /** A push to a branch the service lists as a preview branch. */
    readonly dispatchBranchEvent: (input: {
        branchName: string
        commitSha: string
        serviceId: string
        repositoryUrl: string
        deliveryId: string
        payload?: unknown
    }) => Effect.Effect<
        PreviewDispatchResult,
        unknown,
        | NamingRequirements
        | ProvisioningRequirements
        | DomainRouting
        | RequirementsOfShape<DomainRoutingShape>
        | RequirementsOfShape<DeploymentTriggerGatewayShape>
    >
}

// T032: Webhook-driven preview create/update orchestration.
// T037: Emits typed lifecycle audit events via PreviewLifecycleEventService.
/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GithubWebhookDispatchService extends Context.Service<
    GithubWebhookDispatchService,
    GithubWebhookDispatchServiceShape
>()('fleet/GithubWebhookDispatchService') {
    static readonly live = class GithubWebhookDispatchServiceImpl implements GithubWebhookDispatchServiceShape {
        /**
         * DEPLOY-104: the ONE naming step, shared by create and cleanup. Both must resolve the same
         * name and host — two copies of this derivation is how cleanup ended up looking for a
         * preview create never made (`pr-<n>` vs the naming service).
         */
        private previewNamingFor(input: {
            serviceId: string
            branchName: string
            prNumber?: number | null
            commitSha?: string | null
            previewUrlPattern?: string | null
            namingStrategy?: 'pr' | 'branch'
        }): Effect.Effect<
            PreviewNamingPair,
            unknown,
            | NamingRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
        > {
            return Effect.gen(function* () {
                // The base domain comes from the service's primary domain mapping
                // (data-driven — never env vars, never a `.local` fallback).
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(input.serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                const strategy =
                    input.namingStrategy ??
                    (input.prNumber == null ? 'branch' : 'pr')
                // A preview answers one label under the SHARED zone: its wildcard certificate
                // (`*.sebille.dev`) cannot cover `preview-x.agent.sebille.dev`. When the service's
                // domain is itself a subdomain, previews move to the zone above it.
                const base = (domain: string): string => {
                    const labels = domain.split('.').filter(Boolean)
                    return labels.length > 2
                        ? labels.slice(1).join('.')
                        : domain
                }
                const previewDomain =
                    primary?.domain === undefined ? null : base(primary.domain)
                const urlPattern =
                    input.previewUrlPattern ??
                    (previewDomain !== null
                        ? strategy === 'branch'
                            ? `preview-{{branch}}.${previewDomain}`
                            : `preview-pr-{{pr_number}}.${previewDomain}`
                        : strategy === 'branch'
                          ? 'preview-{{branch}}'
                          : 'preview-pr-{{pr_number}}')

                const naming = yield* PreviewNaming
                return yield* naming.buildPreviewName({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.prNumber ?? null,
                    commitSha: input.commitSha,
                    urlPattern,
                    namingStrategy: strategy,
                })
            })
        }

        private handlePrOpenedOrUpdated(input: {
            prNumber: number
            branchName: string
            commitSha: string
            serviceId: string
            previewTemplateId?: string | null
            previewUrlPattern?: string | null
            deliveryId: string
            payload?: unknown
            action: string
            /** DEPLOY-106: derived from the verified body; the run passes it to runtime. */
            isFork?: boolean
        }): Effect.Effect<
            PreviewDispatchResult,
            unknown,
            | NamingRequirements
            | LifecycleRequirements
            | ProvisioningRequirements
            | PreviewRunRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
        > {
            return Effect.gen({ self: this }, function* () {
                const previewNaming = yield* this.previewNamingFor({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.prNumber,
                    commitSha: input.commitSha,
                    previewUrlPattern: input.previewUrlPattern,
                })

                const isCreate = input.action === 'opened'
                const timestamp = new Date().toISOString()
                const lifecycle = yield* PreviewLifecycleEventService
                const provisioning = yield* PreviewProvisioningService

                // DEPLOY-108: the project's preview quota decides BEFORE a run is
                // deployed or a DNS record exists. A refused preview leaves nothing
                // behind, and the refusal is what the webhook acknowledges.
                const admission = yield* provisioning.canProvisionPreview({
                    serviceId: input.serviceId,
                    previewName: previewNaming.previewName,
                    prNumber: input.prNumber,
                    deliveryId: input.deliveryId,
                })
                if (!admission.allowed) {
                    yield* Effect.logWarning(
                        `Preview ${previewNaming.previewName} refused: ${admission.reason} (service=${input.serviceId})`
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
                        { serviceId: input.serviceId },
                        {
                            serviceId: input.serviceId,
                            previewName: previewNaming.previewName,
                            resolvedUrl: previewNaming.resolvedUrl,
                            branchName: input.branchName,
                            prNumber: input.prNumber,
                            commitSha: input.commitSha,
                            previewTemplateId: input.previewTemplateId ?? null,
                            deliveryId: input.deliveryId,
                            timestamp,
                        }
                    )
                    yield* Effect.logInfo(
                        `Preview created: ${previewNaming.previewName} for PR #${String(input.prNumber)} (service=${input.serviceId})`
                    )
                } else {
                    yield* lifecycle.emitEffect(
                        'previewUpdated',
                        { serviceId: input.serviceId },
                        {
                            serviceId: input.serviceId,
                            previewName: previewNaming.previewName,
                            resolvedUrl: previewNaming.resolvedUrl,
                            branchName: input.branchName,
                            prNumber: input.prNumber,
                            commitSha: input.commitSha,
                            deliveryId: input.deliveryId,
                            timestamp,
                        }
                    )
                    yield* Effect.logInfo(
                        `Preview updated: ${previewNaming.previewName} (service=${input.serviceId})`
                    )
                }

                // PROJ-164: the PR deploys its whole GRAPH as one run — the linked service alone
                // is the old, wrong answer. A plan the stored graph cannot express is said out
                // loud, and the single-service trigger stays the fallback for it.
                const run = yield* this.deployRunFor({
                    serviceId: input.serviceId,
                    deliveryId: input.deliveryId,
                    previewName: previewNaming.previewName,
                    isFork: input.isFork === true,
                })
                // DEPLOY-103: when no run plan exists, the single-service relay is what builds the
                // PR. Its deployment id is what the preview row must point at — otherwise the row
                // attaches to whichever deployment of the service happened to be latest.
                let singleServiceDeploymentId: string | null = null
                if (run.reason !== null) {
                    yield* Effect.logWarning(
                        `Preview run not deployed for PR #${String(input.prNumber)} (${run.reason}); falling back to the single-service trigger`
                    )
                    const gateway = yield* DeploymentTriggerGateway
                    const relayed = yield* recover(
                        gateway.relay({
                            provider: 'github',
                            eventName: 'pull_request',
                            deliveryId: input.deliveryId,
                            payload: input.payload ?? {},
                        }),
                        (error) =>
                            Effect.logWarning(
                                `Single-service fallback failed for PR #${String(input.prNumber)}: ${describeFailure(error)}`
                            ).pipe(Effect.as(null))
                    )
                    singleServiceDeploymentId = relayed?.deploymentId ?? null
                }
                const previewDeploymentId =
                    run.deploymentId ?? singleServiceDeploymentId

                // DEPLOY-107: provisioning is QUEUED, not detached unobserved: the queue is
                // bounded and the job settles the preview row, so its failure is visible on
                // the row instead of only in a log line.
                const queued = yield* provisioning.enqueuePreview({
                    serviceId: input.serviceId,
                    previewName: previewNaming.previewName,
                    branchName: input.branchName,
                    prNumber: input.prNumber,
                    commitSha: input.commitSha,
                    deliveryId: input.deliveryId,
                    // The row is what teardown reads back: it names the run, so a PR
                    // close releases the whole graph instead of one deployment.
                    ...(run.runId === null ? {} : { runId: run.runId }),
                    ...(previewDeploymentId === null
                        ? {}
                        : { deploymentId: previewDeploymentId }),
                })
                if (!queued.accepted) {
                    // The quota filled between admission and the queue: the deployment this
                    // PR just made must not outlive the refused preview.
                    const gateway = yield* DeploymentTriggerGateway
                    const notReleased = (error: unknown) =>
                        Effect.logWarning(
                            `Refused preview deployment not released: ${describeFailure(error)}`
                        )
                    if (run.runId !== null) {
                        yield* recover(
                            gateway.teardownPreviewRun(run.runId),
                            notReleased
                        )
                    } else if (previewDeploymentId !== null) {
                        yield* recover(
                            gateway.teardownPreview(previewDeploymentId),
                            notReleased
                        )
                    }
                    return {
                        action: 'skipped',
                        reason: queued.reason,
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                return {
                    action: isCreate ? 'created' : 'updated',
                    reason:
                        run.runId === null
                            ? `${isCreate ? 'pr_opened' : 'pr_synchronize'}:single_service`
                            : isCreate
                              ? 'pr_opened'
                              : 'pr_synchronize',
                    previewName: previewNaming.previewName,
                    resolvedUrl: previewNaming.resolvedUrl,
                    ...(run.runId === null ? {} : { runId: run.runId }),
                } satisfies PreviewDispatchResult
            })
        }

        /**
         * Deploy the PR as a preview RUN, or answer why there is no plan.
         *
         * A graph with no dependency edges is not a topology: the caller's single-service trigger
         * handles it. A graph that EXISTS but cannot be expressed in a plan is a reason too —
         * never a one-service deployment reported as a run.
         */
        private deployRunFor(input: {
            serviceId: string
            deliveryId: string
            previewName: string
            /** DEPLOY-106: a fork PR's run is gated by the project and receives no environment. */
            isFork?: boolean
        }): Effect.Effect<
            {
                readonly runId: string | null
                readonly deploymentId: string | null
                /** Why there is no run; null when there is one. */
                readonly reason: string | null
            },
            unknown,
            PreviewRunRequirements
        > {
            const noRun = (reason: string) => ({
                runId: null,
                deploymentId: null,
                reason,
            })
            return Effect.gen(function* () {
                const store = yield* PreviewEnvironmentStore
                const graph = yield* store.findDependencyGraphForService(
                    input.serviceId
                )
                if (graph === null) {
                    return noRun(`service '${input.serviceId}' not found`)
                }

                const outcome = buildPreviewRunPlan({
                    rootServiceId: input.serviceId,
                    projectId: graph.projectId,
                    edges: graph.edges,
                })
                if (outcome.plan === null) {
                    return noRun(outcome.reason)
                }

                const gateway = yield* DeploymentTriggerGateway
                // A new commit SUPERSEDES the previous run: release it first, so a PR's pushes do
                // not pile up owned resources. Only after a plan exists — a plan we cannot build
                // must not take the working preview down with it.
                const previous = yield* store.findActiveBySubdomain(
                    input.previewName
                )
                const previousRunId = previous?.runId ?? null
                if (previousRunId !== null) {
                    yield* recover(
                        gateway.teardownPreviewRun(previousRunId),
                        (error) =>
                            Effect.logWarning(
                                `Previous preview run ${previousRunId} could not be released: ${describeFailure(error)}`
                            )
                    )
                }

                const run = yield* gateway.deployPreviewRun(outcome.plan, {
                    isFork: input.isFork === true,
                })
                const root = run.waves
                    .flatMap((wave) => wave.deployments)
                    .find((entry) => entry.key === input.serviceId)
                yield* Effect.logInfo(
                    `Preview run ${run.runId} deployed for service=${input.serviceId} (delivery=${input.deliveryId}, waves=${String(run.waves.length)})`
                )
                return {
                    runId: run.runId,
                    deploymentId: root?.deploymentId ?? null,
                    reason: null,
                }
            })
        }

        private handlePrClosed(input: {
            prNumber: number
            branchName: string
            commitSha: string
            merged: boolean
            serviceId: string
            previewTemplateId?: string | null
            previewUrlPattern?: string | null
            deliveryId: string
        }): Effect.Effect<
            PreviewDispatchResult,
            unknown,
            | LifecycleRequirements
            | ProvisioningRequirements
            | PreviewCleanupPolicy
            | StoreRequirements
            | NamingRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
        > {
            return Effect.gen({ self: this }, function* () {
                const trigger = input.merged ? 'merge' : 'close'
                // The project's `autoCleanupDays` is the TTL everywhere else; the
                // cleanup decision must read the same value, not a literal.
                const store = yield* PreviewEnvironmentStore
                const policy = yield* store.findPolicyForService(
                    input.serviceId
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

                // DEPLOY-104: resolve the SAME name the create path used.
                const previewNaming = yield* this.previewNamingFor({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.prNumber,
                    commitSha: input.commitSha,
                    previewUrlPattern: input.previewUrlPattern,
                })
                const previewName = previewNaming.previewName

                const lifecycle = yield* PreviewLifecycleEventService
                yield* lifecycle.emitEffect(
                    'previewCleaned',
                    { serviceId: input.serviceId },
                    {
                        serviceId: input.serviceId,
                        previewName,
                        trigger,
                        reason: decision.reason,
                        deliveryId: input.deliveryId,
                        timestamp: new Date().toISOString(),
                    }
                )

                yield* Effect.logInfo(
                    `Preview cleaned: ${previewName} trigger=${trigger} reason=${decision.reason} (service=${input.serviceId})`
                )

                // Deactivate route + remove DNS record + mark preview rows inactive.
                const provisioning = yield* PreviewProvisioningService
                yield* Effect.forkDetach(
                    recover(
                        provisioning.cleanupPreview({
                            serviceId: input.serviceId,
                            previewName,
                            branchName: input.branchName,
                            prNumber: input.prNumber,
                            trigger,
                            reason: decision.reason,
                            deliveryId: input.deliveryId,
                        }),
                        (error) =>
                            Effect.logWarning(
                                `Preview cleanup failed for ${previewName}: ${describeFailure(error)}`
                            )
                    )
                )

                return {
                    action: 'cleaned',
                    reason: decision.reason,
                    previewName,
                } satisfies PreviewDispatchResult
            })
        }

        dispatchPrEvent(
            event: GithubPrEvent
        ): ReturnType<GithubWebhookDispatchServiceShape['dispatchPrEvent']> {
            return Effect.gen({ self: this }, function* () {
                const {
                    action,
                    prNumber,
                    branchName,
                    commitSha,
                    merged,
                    serviceId,
                    projectId,
                    previewTemplateId,
                    previewUrlPattern,
                    deliveryId,
                    payload,
                    isFork,
                } = event
                // DEPLOY-106: when the caller did not classify the PR, read the verified body.
                const pullRequestIsFork =
                    isFork ?? isForkPullRequestPayload(payload)

                // T0xx: Wire the per-project github_deployment_rules into the decision
                // before the default behavior, so an event can be gated (skip) or
                // explicitly routed (deploy/preview) by configured rules. The webhook
                // controller passes the linked service's projectId (DEPLOY-094), so the
                // rules run for a real project instead of being silently skipped. Path
                // conditions are not evaluated here: a PR payload carries no diff (the
                // push gate evaluates them).
                if (projectId) {
                    const rules = yield* GithubDeploymentRuleService
                    const rule = yield* rules.resolveAction({
                        projectId,
                        event: 'pull_request',
                        branch: branchName,
                    })
                    if (rule.action === 'skip') {
                        yield* Effect.logInfo(
                            `PR #${String(prNumber)} skipped by rule (${rule.reason})`
                        )
                        return {
                            action: 'skipped',
                            reason: rule.reason,
                        } satisfies PreviewDispatchResult
                    }
                }

                if (action === 'closed') {
                    return yield* this.handlePrClosed({
                        prNumber,
                        branchName,
                        commitSha,
                        merged,
                        serviceId,
                        previewTemplateId,
                        previewUrlPattern,
                        deliveryId,
                    })
                }

                return yield* this.handlePrOpenedOrUpdated({
                    prNumber,
                    branchName,
                    commitSha,
                    serviceId,
                    previewTemplateId,
                    previewUrlPattern,
                    deliveryId,
                    payload,
                    action,
                    isFork: pullRequestIsFork,
                })
            })
        }

        /**
         * A push to a branch the service lists as a preview branch: provision a preview named
         * after the branch and deploy that ref into the preview environment. No pull request is
         * involved, so nothing here writes a commit status or a PR comment.
         */
        dispatchBranchEvent(input: {
            branchName: string
            commitSha: string
            serviceId: string
            repositoryUrl: string
            deliveryId: string
            payload?: unknown
        }): ReturnType<
            GithubWebhookDispatchServiceShape['dispatchBranchEvent']
        > {
            return Effect.gen({ self: this }, function* () {
                const previewNaming = yield* this.previewNamingFor({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: null,
                    commitSha: input.commitSha,
                    namingStrategy: 'branch',
                })
                const provisioning = yield* PreviewProvisioningService
                const admission = yield* provisioning.canProvisionPreview({
                    serviceId: input.serviceId,
                    previewName: previewNaming.previewName,
                    prNumber: null,
                    deliveryId: input.deliveryId,
                })
                if (!admission.allowed) {
                    return {
                        action: 'skipped',
                        reason: admission.reason,
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                const gateway = yield* DeploymentTriggerGateway
                const deployed = yield* recover(
                    gateway.triggerDeployment({
                        serviceId: input.serviceId,
                        repositoryUrl: input.repositoryUrl,
                        branch: input.branchName,
                        commitSha: input.commitSha,
                        environment: 'preview',
                        deliveryId: input.deliveryId,
                    }),
                    (error) =>
                        Effect.logWarning(
                            `Branch preview deployment failed for ${input.branchName}: ${describeFailure(error)}`
                        ).pipe(Effect.as(null))
                )
                if (deployed === null) {
                    return {
                        action: 'skipped',
                        reason: 'branch_preview_deploy_failed',
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }

                const queued = yield* provisioning.enqueuePreview({
                    serviceId: input.serviceId,
                    previewName: previewNaming.previewName,
                    branchName: input.branchName,
                    prNumber: null,
                    commitSha: input.commitSha,
                    deliveryId: input.deliveryId,
                    deploymentId: deployed.deploymentId,
                })
                if (!queued.accepted) {
                    yield* recover(
                        gateway.teardownPreview(deployed.deploymentId),
                        (error) =>
                            Effect.logWarning(
                                `Refused branch preview not released: ${describeFailure(error)}`
                            )
                    )
                    return {
                        action: 'skipped',
                        reason: queued.reason,
                        previewName: previewNaming.previewName,
                    } satisfies PreviewDispatchResult
                }
                return {
                    action: 'created',
                    reason: 'branch_preview',
                    previewName: previewNaming.previewName,
                    resolvedUrl: previewNaming.resolvedUrl,
                } satisfies PreviewDispatchResult
            })
        }
    }
}
