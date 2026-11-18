import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { describeFailure, recover } from '@/core/effects'
import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PreviewCleanupPolicy,
    PreviewNaming,
} from '@/core/ports/preview-policy.port'
import { buildPreviewRunPlan } from '@/modules/previews/preview-run-plan'

import { PreviewLifecycleEventService } from '../events/preview-lifecycle-event.service'
import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../repositories/preview-environment.repository'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from './deployment-trigger.gateway'
import {
    GithubDeploymentRuleService,
    type GithubDeploymentRuleServiceShape,
} from './github-deployment-rule.service'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from './preview-provisioning.service'

export type GithubPrAction = 'opened' | 'synchronize' | 'reopened' | 'closed'

export type GithubPrEvent = {
    action: GithubPrAction
    /** Project scope for rule evaluation; optional until repo→project resolution is wired. */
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
}

// T032: Webhook-driven preview create/update orchestration.
// T037: Emits typed lifecycle audit events via PreviewLifecycleEventService.
/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GithubWebhookDispatchService extends Context.Service<
    GithubWebhookDispatchService,
    GithubWebhookDispatchServiceShape
>()('fleet/GithubWebhookDispatchService') {
    static readonly live = class GithubWebhookDispatchServiceImpl implements GithubWebhookDispatchServiceShape {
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
                // B2: derive the preview base domain from the service's primary domain
                // mapping (data-driven — never env vars, never a `.local` fallback).
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(input.serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                const baseDomain = primary?.domain
                const urlPattern =
                    input.previewUrlPattern ??
                    (baseDomain
                        ? `preview-pr-{{pr_number}}.${baseDomain}`
                        : 'preview-pr-{{pr_number}}')

                const naming = yield* PreviewNaming
                const previewNaming = yield* naming.buildPreviewName({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.prNumber,
                    commitSha: input.commitSha,
                    urlPattern,
                    namingStrategy: 'pr',
                })

                const isCreate = input.action === 'opened'
                const timestamp = new Date().toISOString()
                const lifecycle = yield* PreviewLifecycleEventService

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
                })
                if (run.reason !== null) {
                    yield* Effect.logWarning(
                        `Preview run not deployed for PR #${String(input.prNumber)} (${run.reason}); falling back to the single-service trigger`
                    )
                    const gateway = yield* DeploymentTriggerGateway
                    yield* recover(
                        gateway.relay({
                            provider: 'github',
                            eventName: 'pull_request',
                            deliveryId: input.deliveryId,
                            payload: input.payload ?? {},
                        }),
                        (error) =>
                            Effect.logWarning(
                                `Single-service fallback failed for PR #${String(input.prNumber)}: ${describeFailure(error)}`
                            )
                    )
                }

                // Provision DNS + route + preview record (non-blocking for the webhook).
                const provisioning = yield* PreviewProvisioningService
                yield* Effect.forkDetach(
                    recover(
                        provisioning.provisionPreview({
                            serviceId: input.serviceId,
                            previewName: previewNaming.previewName,
                            branchName: input.branchName,
                            prNumber: input.prNumber,
                            commitSha: input.commitSha,
                            deliveryId: input.deliveryId,
                            // The row is what teardown reads back: it names the run, so a PR
                            // close releases the whole graph instead of one deployment.
                            ...(run.runId === null ? {} : { runId: run.runId }),
                            ...(run.deploymentId === null
                                ? {}
                                : { deploymentId: run.deploymentId }),
                        }),
                        (error) =>
                            Effect.logWarning(
                                `Preview provisioning failed for ${previewNaming.previewName}: ${describeFailure(error)}`
                            )
                    )
                )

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
                if (previous?.runId != null) {
                    yield* recover(
                        gateway.teardownPreviewRun(previous.runId),
                        (error) =>
                            Effect.logWarning(
                                `Previous preview run ${previous.runId} could not be released: ${describeFailure(error)}`
                            )
                    )
                }

                const run = yield* gateway.deployPreviewRun(outcome.plan)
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
            merged: boolean
            serviceId: string
            previewTemplateId?: string | null
            deliveryId: string
        }): Effect.Effect<
            PreviewDispatchResult,
            unknown,
            | LifecycleRequirements
            | ProvisioningRequirements
            | PreviewCleanupPolicy
            | NamingRequirements
            | DomainRouting
            | RequirementsOf<DomainRoutingShape>
        > {
            return Effect.gen(function* () {
                const trigger = input.merged ? 'merge' : 'close'
                const cleanupPolicy = yield* PreviewCleanupPolicy
                const decision = cleanupPolicy.shouldCleanup(trigger, {
                    autoDeleteOnMerge: true,
                    autoDeleteOnClose: true,
                    ttlHours: 168,
                })

                if (!decision.cleanup) {
                    return {
                        action: 'skipped',
                        reason: decision.reason,
                    } satisfies PreviewDispatchResult
                }

                // DEPLOY-104: resolve the SAME name the create path used. The
                // hardcoded `pr-<n>` diverged from the naming service as soon as
                // the URL pattern changed, so cleanup missed its own preview.
                const routing = yield* DomainRouting
                const urls = yield* routing.resolveServiceUrls(input.serviceId)
                const primary = urls.find((u) => u.isPrimary) ?? urls[0]
                const urlPattern = primary?.domain
                    ? `preview-pr-{{pr_number}}.${primary.domain}`
                    : 'preview-pr-{{pr_number}}'
                const naming = yield* PreviewNaming
                const previewNaming = yield* naming.buildPreviewName({
                    serviceId: input.serviceId,
                    branchName: input.branchName,
                    prNumber: input.prNumber,
                    urlPattern,
                    namingStrategy: 'pr',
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
                } = event

                // T0xx: Wire the per-project github_deployment_rules into the decision
                // before the default behavior, so an event can be gated (skip) or
                // explicitly routed (deploy/preview) by configured rules. Only runs
                // when a real projectId is available (repo→project resolution not yet
                // wired in the webhook controller).
                if (projectId) {
                    const rules = yield* GithubDeploymentRuleService
                    const rule = yield* rules.resolveAction({
                        projectId,
                        event: 'pull_request',
                        branch: branchName,
                        changedFiles: [],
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
                        merged,
                        serviceId,
                        previewTemplateId,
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
                })
            })
        }
    }
}
