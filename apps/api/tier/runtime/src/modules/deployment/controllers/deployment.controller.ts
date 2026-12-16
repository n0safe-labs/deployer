import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import {
    accessDeferred,
    accessDelegated,
    accessPublic,
    procedure,
} from '@deployer/nest-effect'
import { domainErrorOptions } from '@deployer/orpc-utils'
import {
    deploymentContract,
    deploymentPeerContract,
    deploymentSettingsImpactContract,
} from '@deployer/runtime-contracts'
import type { DeploymentDeployHookInput } from '@deployer/runtime-contracts/modules/deployment/deploy-hook'
import { deploymentImageUpdateRouter } from '@deployer/runtime-contracts/modules/deployment/image-auto-update'
import {
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { DeploymentStreamOrchestratorService } from '../mesh/services/deployment-stream-orchestrator.service'
import { DeploymentQueueLifecycle } from '../queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import { DeploymentImageAutoUpdate } from '../services/deployment-image-auto-update/deployment-image-auto-update.service'
import { DeploymentPreviewService } from '../services/deployment-preview.service'
import { DeploymentProbeService } from '../services/deployment-probe/deployment-probe.service'
import { DeploymentRedeployStatusService } from '../services/deployment-redeploy-status/deployment-redeploy-status.service'
import { DeploymentScalePreviewService } from '../services/deployment-scale/deployment-scale-preview.service'
import { DeploymentScaleService } from '../services/deployment-scale/deployment-scale.service'
import { DeploymentSettingsImpact } from '../services/deployment-settings-impact.service'
import { DeploymentService } from '../services/deployment/deployment.service'
import { OrphanReconciliationService } from '../services/orphan-reconciliation/orphan-reconciliation.service'
import { PreviewTeardownService } from '../services/preview-teardown/preview-teardown.service'
import { DeployHookService } from '../triggers/deploy-hook/deploy-hook.service'
import { DeploymentEventTriggerService } from '../triggers/deployment-event-trigger/deployment-event-trigger.service'

import { callerId, platformRoleOf } from './requester'

/**
 * Project membership is resolved beside the data, in `DeploymentService`: this process cannot see the project tier's
 * collaborator rows, so the controller declares that the decision is made there (`SEC-010`, `AUTHZ-012`). A read names a
 * deployment, service, project, run or job; the service requires that scope for every id it returns (`DEPLOY-089`).
 */
const READ_SCOPE_REASON =
    'the deployment service narrows the query and requires project membership for every id it returns'

/** A mutation names a stored resource whose project the service resolves before acting (`SEC-010`). */
const WRITE_SCOPE_REASON =
    'the deployment service checks project membership against the stored deployment/service before acting'

/** A PEER call: the relaying service signs the claim that authenticates it, and the runtime checks the delivery inside. */
const EVENT_PEER_REASON =
    'fleet relays a provider event and signs the claim that authenticates it; the trigger service checks the delivery inside'

/** A PEER call: fleet owns the preview lifecycle and signs the claim; the runtime checks the preview it acts on inside. */
const PREVIEW_PEER_REASON =
    'fleet owns the preview lifecycle and signs the claim that authenticates the call; the runtime checks the preview it tears down or starts inside'

/**
 * A deploy-hook call has no session: its bearer token IS the credential (`DEPLOY-081`).
 * The handler verifies it against the stored hash in constant time before dispatch, so
 * the declaration must not pretend a session gate applies.
 */
const DEPLOY_HOOK_REASON =
    'the deploy-hook token is the caller credential; the handler verifies it in constant time before any deployment is queued'

/** Every field of the hook query is optional, so an absent query IS the empty one. */
const NO_DEPLOY_HOOK_QUERY: DeploymentDeployHookInput = {}

@Controller()
export class DeploymentController {
    private static resolvePlatformRole(context: unknown): PlatformRole | null {
        return platformRoleOf(context)
    }

    /**
     * One header off the request, across the transports the API runs on: a fetch
     * `Request` under the HTTP gateway, an Express request in the e2e harness, and
     * a plain object in a spec. Express repeats a header as an ARRAY, so the first
     * string wins.
     */
    private static headerOf(context: unknown, name: string): string | null {
        const request =
            context !== null && typeof context === 'object'
                ? (context as { request?: { headers?: unknown } }).request
                : undefined
        const headers = request?.headers
        if (headers instanceof Headers) return headers.get(name)
        if (headers === null || typeof headers !== 'object') return null
        const record = headers as Record<string, unknown>
        const value = record[name] ?? record[name.toLowerCase()]
        if (typeof value === 'string') return value === '' ? null : value
        if (Array.isArray(value)) {
            const first = value.find(
                (entry): entry is string => typeof entry === 'string'
            )
            return first ?? null
        }
        return null
    }

    // ── ROUTE ORDER MATTERS ──────────────────────────────────────────────────
    // Nest registers routes in method order, and `trigger` below is `POST /deployments/:serviceId`:
    // declared first, it captures `POST /deployments/trigger-event` and answers it as a deployment
    // trigger (a 400 or 401 about `serviceId` and `previewName`). This peer-only procedure therefore
    // has to be registered before any `/:param` route.
    // The global session guard would turn a peer's call into a 401 before the claim is read, so the
    // procedure opts out of it: `requireSystemActor` below is its only gate.
    /**
     * A BRANCH PREVIEW start: a peer service (fleet) asks for one service at one ref in one
     * environment, vouched for by a signed system-actor claim. Same route-order rule as
     * `triggerFromEvent` — registered before every `/:param` route.
     */
    /**
     * Registered BEFORE any `POST /deployments/:param`: this route would otherwise be
     * captured by the single-service trigger.
     */
    @Implement(deploymentSettingsImpactContract)
    settingsImpact() {
        return procedure(deploymentSettingsImpactContract)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const impact = yield* DeploymentSettingsImpact
                return yield* impact.plan({
                    serviceId: input.serviceId,
                    set: input.set,
                    unset: input.unset,
                    requesterId: callerId(context),
                    requesterPlatformRole:
                        DeploymentController.resolvePlatformRole(context),
                })
            })
    }

    @Implement(deploymentPeerContract.previewSleep)
    previewSleep() {
        return procedure(deploymentPeerContract.previewSleep)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const previews = yield* DeploymentPreviewService
                return yield* previews.sleep(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentPeerContract.previewWake)
    previewWake() {
        return procedure(deploymentPeerContract.previewWake)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const previews = yield* DeploymentPreviewService
                return yield* previews.wake(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentPeerContract.triggerAsSystem)
    triggerAsSystem() {
        return procedure(deploymentPeerContract.triggerAsSystem)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(EVENT_PEER_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const started = yield* deployments.triggerDeploymentAsSystem(
                    input,
                    `fleet:${context.systemActor.source}`
                )
                return {
                    deploymentId: started.id,
                    status: started.status,
                    message: 'Deployment queued',
                }
            })
    }

    @Implement(deploymentContract.triggerFromEvent)
    triggerFromEvent() {
        // Not `requireAuth()`: the caller is a peer service relaying a provider event, vouched
        // for by a signed system-actor claim. A user session cannot reach this procedure.
        return procedure(deploymentContract.triggerFromEvent)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(EVENT_PEER_REASON))
            .effect(function* ({ input, context }) {
                const trigger = yield* DeploymentEventTriggerService
                return yield* trigger.trigger(
                    input,
                    context.systemActor.deliveryId
                )
            })
    }

    /**
     * DEPLOY-104: retire a preview's runner resource. Peer-only for the same
     * reason as `triggerFromEvent` — fleet owns the preview lifecycle (PR close,
     * TTL sweep) and has no user session to present.
     */
    @Implement(deploymentContract.teardownPreview)
    teardownPreview() {
        return procedure(deploymentContract.teardownPreview)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PREVIEW_PEER_REASON))
            .effect(function* ({ input }) {
                const teardown = yield* PreviewTeardownService
                return yield* teardown.teardown(input.params.deploymentId)
            })
    }

    /**
     * PROJ-164: execute a resolved PREVIEW plan — every dependency the PR graph
     * names, not just the linked service. Peer-only: fleet resolves the plan from
     * the webhook and calls this as the system actor.
     */
    @Implement(deploymentContract.deployPreviewRun)
    deployPreviewRun() {
        return procedure(deploymentContract.deployPreviewRun)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PREVIEW_PEER_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const source = context.systemActor.source
                return yield* deployments.deployPreviewRun(
                    input,
                    source,
                    null,
                    source
                )
            })
    }

    /** PROJ-164: release what a preview RUN created (PR close, TTL sweep). Idempotent. */
    @Implement(deploymentContract.teardownPreviewRun)
    teardownPreviewRun() {
        return procedure(deploymentContract.teardownPreviewRun)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PREVIEW_PEER_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const source = context.systemActor.source
                return yield* deployments.teardownRun(
                    input.params.runId,
                    source,
                    null,
                    source
                )
            })
    }

    @Implement(deploymentContract.list)
    list() {
        return procedure(deploymentContract.list)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    listReadScope(input.query),
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listDeployments(input.query)
            })
    }

    /**
     * PROJ-089: the approval inbox. Declared before `findById` because `pending-approvals`
     * is the literal that `GET /deployments/:id` would otherwise capture as an id.
     */
    @Implement(deploymentContract.listPendingApprovals)
    listPendingApprovals() {
        return procedure(deploymentContract.listPendingApprovals)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.listPendingApprovals(
                    input.query ?? {},
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.listServicePreviews)
    listServicePreviews() {
        return procedure(deploymentContract.listServicePreviews)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.params.serviceId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listServicePreviews(
                    input.params.serviceId
                )
            })
    }

    @Implement(deploymentContract.promoteServicePreview)
    promoteServicePreview() {
        return procedure(deploymentContract.promoteServicePreview)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.promoteServicePreview(
                    input.params.serviceId,
                    input.body.previewName,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.findById)
    findById() {
        return procedure(deploymentContract.findById)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getDeploymentById(input.params.id)
            })
    }

    /**
     * FEAT-052: report or remove managed resources no deployment row claims.
     * Declared BEFORE `trigger`, whose `POST /deployments/:serviceId` would
     * otherwise capture `POST /deployments/reconcile-orphans`.
     */
    @Implement(deploymentContract.reconcileOrphans)
    reconcileOrphans() {
        return procedure(deploymentContract.reconcileOrphans)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const reconciler = yield* OrphanReconciliationService
                return yield* reconciler.reconcile({
                    dryRun: input.dryRun,
                })
            })
    }

    /** FEAT-034: scale the live swarm service behind this service id. */
    @Implement(deploymentContract.scale)
    scale() {
        return procedure(deploymentContract.scale)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const scaling = yield* DeploymentScaleService
                return yield* scaling.scale({
                    serviceId: input.params.serviceId,
                    replicas: input.body.replicas,
                    requesterId: callerId(context),
                    requesterPlatformRole:
                        DeploymentController.resolvePlatformRole(context),
                })
            })
    }

    /** D01: what the apply path would do at this count — no engine write, no row. */
    @Implement(deploymentContract.scalePreview)
    scalePreview() {
        return procedure(deploymentContract.scalePreview)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const preview = yield* DeploymentScalePreviewService
                return yield* preview.preview({
                    serviceId: input.params.serviceId,
                    replicas: input.body.replicas,
                    requesterId: callerId(context),
                    requesterPlatformRole:
                        DeploymentController.resolvePlatformRole(context),
                })
            })
    }

    /**
     * Resolve what a release WOULD do without writing anything. Declared before
     * `trigger`, whose `POST /deployments/:serviceId` would otherwise capture it.
     */
    @Implement(deploymentContract.dryRun)
    dryRun() {
        return procedure(deploymentContract.dryRun)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.dryRunDeployment(
                    input,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.canaryPromote)
    canaryPromote() {
        return procedure(deploymentContract.canaryPromote)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.setDeploymentCanary(
                    input.params.id,
                    'promote',
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context),
                    input.body?.reason
                )
            })
    }

    @Implement(deploymentContract.canaryAbort)
    canaryAbort() {
        return procedure(deploymentContract.canaryAbort)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.setDeploymentCanary(
                    input.params.id,
                    'abort',
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context),
                    input.body?.reason
                )
            })
    }

    /**
     * PROJ-030: does the saved config/env still match the deployment in force?
     * A read of the service and its latest successful run, so it takes the read
     * scope: whoever can see the service may see the badge.
     */
    @Implement(deploymentContract.redeployStatus)
    redeployStatus() {
        return procedure(deploymentContract.redeployStatus)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const redeploy = yield* DeploymentRedeployStatusService
                return yield* redeploy.redeployStatus({
                    serviceId: input.params.serviceId,
                    environment: input.query.environment,
                    requesterId: callerId(context),
                    requesterPlatformRole:
                        DeploymentController.resolvePlatformRole(context),
                })
            })
    }

    /**
     * DEPLOY-081: `POST /deployments/hooks/:serviceId` — the entry point a CI job
     * calls. Public by design (no session), protected by the per-service token, a
     * constant-time compare, and two sliding-window budgets. The deployment itself
     * is queued through the trigger registry as the system actor, exactly like any
     * other event-triggered deploy.
     */
    @Implement(deploymentContract.deployHook)
    deployHook() {
        return procedure(deploymentContract.deployHook)
            .use(accessPublic(DEPLOY_HOOK_REASON))
            .effect(function* ({ input, context, errors }) {
                const hooks = yield* DeployHookService
                // The contract marks the query optional; normalise once rather than at
                // every read.
                const query = input.query ?? NO_DEPLOY_HOOK_QUERY
                const token =
                    query.token ??
                    DeploymentController.headerOf(
                        context,
                        'x-deploy-hook-token'
                    )
                const address = DeploymentController.headerOf(
                    context,
                    'x-forwarded-for'
                )?.split(',')[0]
                const call = {
                    serviceId: input.params.serviceId,
                    token,
                    ...(query.tag === undefined ? {} : { tag: query.tag }),
                    ...(query.environment === undefined
                        ? {}
                        : { environment: query.environment }),
                    ...(address === undefined || address.trim() === ''
                        ? {}
                        : { clientKey: address.trim() }),
                }
                const result = yield* hooks.dispatch(call)
                if (result.outcome === 'rate_limited') {
                    return yield* Effect.fail(
                        errors.TOO_MANY_REQUESTS(
                            domainErrorOptions(
                                'TOO_MANY_REQUESTS',
                                429,
                                `Too many deploy hook calls — retry in ${String(
                                    Math.ceil(result.retryAfterMs / 1000)
                                )}s`
                            )
                        )
                    )
                }
                return {
                    deploymentId: result.deploymentId,
                    status: result.deploymentStatus,
                    message: 'Deployment queued by deploy hook',
                }
            })
    }

    /**
     * FEAT-069: run one image auto-update check now. The service proves deploy
     * access itself and persists the outcome; an unsupported source or a failed
     * registry read is returned as a status, not as a silent success.
     */
    @Implement(deploymentContract.checkImageAutoUpdate)
    checkImageAutoUpdate() {
        return procedure(deploymentContract.checkImageAutoUpdate)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const updates = yield* DeploymentImageAutoUpdate
                return yield* updates.checkNow(
                    input.params.serviceId,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    /**
     * E10: compare the configured image tag with the deployment in force,
     * read-only. The service proves the same deploy access as the manual
     * check, resolves the registry digest, and queues/writes nothing.
     */
    // The ROUTER child carries the `/deployments` OpenAPI prefix; the bare
    // procedure contract does not, so implementing it directly would register
    // `/{serviceId}/image-update` while the BFF calls
    // `/deployments/{serviceId}/image-update`.
    @Implement(deploymentImageUpdateRouter.compareImageUpdate)
    compareImageUpdate() {
        return procedure(deploymentImageUpdateRouter.compareImageUpdate)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const updates = yield* DeploymentImageAutoUpdate
                return yield* updates.compare(
                    input.params.serviceId,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.trigger)
    trigger() {
        return procedure(deploymentContract.trigger)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const deployment = yield* deployments.triggerDeployment(
                    input,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    deploymentId: deployment.id,
                    status: deployment.status,
                    message:
                        deployment.status === 'awaiting_approval'
                            ? 'Deployment is waiting for production approval'
                            : 'Deployment queued successfully',
                }
            })
    }

    @Implement(deploymentContract.uploadBundle)
    uploadBundle() {
        return procedure(deploymentContract.uploadBundle)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.uploadBundle(
                    {
                        file: input.file,
                        fileName: input.fileName,
                        ...(input.serviceId
                            ? { serviceId: input.serviceId }
                            : {}),
                    },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.cancel)
    cancel() {
        return procedure(deploymentContract.cancel)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const result = yield* deployments.cancelDeployment(
                    input.params.id,
                    callerId(context),
                    input.body?.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    success: true,
                    message: 'Deployment cancelled successfully',
                    deploymentId: result.deploymentId,
                    cancelledAt: result.cancelledAt,
                }
            })
    }

    @Implement(deploymentContract.rollback)
    rollback() {
        return procedure(deploymentContract.rollback)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const rollback = yield* deployments.rollbackDeployment(
                    input.params.id,
                    input.body.targetDeploymentId,
                    callerId(context),
                    input.body.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    rollbackDeploymentId: rollback.id,
                    message: 'Rollback deployment queued successfully',
                }
            })
    }

    @Implement(deploymentContract.promote)
    promote() {
        return procedure(deploymentContract.promote)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const promoted = yield* deployments.promoteDeployment(
                    input.params.id,
                    input.body.environmentId,
                    callerId(context),
                    input.body.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    deploymentId: promoted.id,
                    status: promoted.status,
                    message:
                        promoted.status === 'awaiting_approval'
                            ? 'Promotion is waiting for approval'
                            : 'Promotion queued successfully',
                }
            })
    }

    @Implement(deploymentContract.getLogs)
    getLogs() {
        return procedure(deploymentContract.getLogs)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getDeploymentLogs(
                    input.params.id,
                    input.query.limit,
                    input.query.offset,
                    {
                        level: input.query.level,
                        phase: input.query.phase,
                        step: input.query.step,
                    },
                    {
                        includeRetrySummary: input.query.includeRetrySummary,
                        tail: input.query.tail,
                    }
                )
            })
    }

    @Implement(deploymentContract.downloadLogs)
    downloadLogs() {
        return procedure(deploymentContract.downloadLogs)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const query = input.query ?? {}
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.downloadDeploymentLogs(
                    input.params.id,
                    {
                        level: query.level,
                        phase: query.phase,
                        step: query.step,
                    }
                )
            })
    }

    @Implement(deploymentContract.retry)
    retry() {
        return procedure(deploymentContract.retry)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const retry = yield* deployments.retryDeployment(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    retryDeploymentId: retry.id,
                    message:
                        retry.status === 'awaiting_approval'
                            ? 'Retry deployment is waiting for production approval'
                            : 'Retry deployment queued successfully',
                }
            })
    }

    @Implement(deploymentContract.replay)
    replay() {
        return procedure(deploymentContract.replay)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.replayDeployment(
                    input.params.id,
                    callerId(context),
                    input.body?.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.rollbackFromManifest)
    rollbackFromManifest() {
        return procedure(deploymentContract.rollbackFromManifest)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const rollback = yield* deployments.rollbackFromManifest(
                    input.params.id,
                    input.body.manifestId,
                    callerId(context),
                    input.body.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
                return {
                    rollbackDeploymentId: rollback.id,
                    message: 'Rollback deployment queued successfully',
                }
            })
    }

    @Implement(deploymentContract.getPassport)
    getPassport() {
        return procedure(deploymentContract.getPassport)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getDeploymentPassport(input.params.id)
            })
    }

    /**
     * E04: the node-step timeline of one attempt — recorded stages carry their
     * evidence, the rest say why nothing was recorded.
     */
    @Implement(deploymentContract.timeline)
    getDeploymentTimeline() {
        return procedure(deploymentContract.timeline)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getDeploymentTimeline(input.params.id)
            })
    }

    /** E04: two attempts of one service compared stage by stage; both ids are scoped. */
    @Implement(deploymentContract.compare)
    compareDeploymentTimelines() {
        return procedure(deploymentContract.compare)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.otherId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.compareDeploymentTimelines(
                    input.params.id,
                    input.params.otherId
                )
            })
    }

    /** E04: what a redeploy from the recorded source would reuse/rebuild — or why it refuses. */
    @Implement(deploymentContract.redeployPlan)
    getRedeploySourcePlan() {
        return procedure(deploymentContract.redeployPlan)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getRedeploySourcePlan(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    /** E04: queue a fresh attempt from the recorded source (pinned commit or stored upload). */
    @Implement(deploymentContract.redeploy)
    redeployFromSource() {
        return procedure(deploymentContract.redeploy)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.redeployFromSource(
                    input.params.id,
                    callerId(context),
                    input.body?.reason,
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.getApproval)
    getApproval() {
        return procedure(deploymentContract.getApproval)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.getDeploymentApproval(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
            })
    }

    @Implement(deploymentContract.approve)
    approve() {
        return procedure(deploymentContract.approve)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.approveDeployment(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context),
                    input.body?.comment
                )
            })
    }

    @Implement(deploymentContract.reject)
    reject() {
        return procedure(deploymentContract.reject)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.rejectDeployment(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context),
                    input.body.reason
                )
            })
    }

    @Implement(deploymentContract.breakGlass)
    breakGlass() {
        return procedure(deploymentContract.breakGlass)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.breakGlassDeployment(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context),
                    input.body.reason
                )
            })
    }

    /**
     * Re-probe the recorded health URL (`36 §4.5`). Read scope: it is one outbound
     * request, so whoever can see the run may learn whether it answers.
     */
    @Implement(deploymentContract.probeHealth)
    probeHealth() {
        return procedure(deploymentContract.probeHealth)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                const probe = yield* DeploymentProbeService
                return yield* probe.probe(input.params.id)
            })
    }

    @Implement(deploymentContract.getRollbackHistory)
    getRollbackHistory() {
        return procedure(deploymentContract.getRollbackHistory)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getRollbackHistory(input.params.id)
            })
    }

    @Implement(deploymentContract.stream)
    stream() {
        return procedure(deploymentContract.stream)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                const orchestrator = yield* DeploymentStreamOrchestratorService
                return yield* orchestrator.openDeploymentStream({
                    deploymentId: input.params.id,
                    replay: input.query.replay,
                    replayLimit: input.query.replayLimit,
                })
            })
    }

    @Implement(deploymentContract.streamService)
    streamService() {
        return procedure(deploymentContract.streamService)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.params.serviceId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return deployments.streamServiceEvents({
                    serviceId: input.params.serviceId,
                    replay: input.query.replay,
                    replayLimit: input.query.replayLimit,
                })
            })
    }

    @Implement(deploymentContract.streamQuery)
    streamQuery() {
        return procedure(deploymentContract.streamQuery)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    {
                        deploymentId: input.query.deploymentId,
                        serviceId: input.query.serviceId,
                        projectId: input.query.projectId,
                    },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return deployments.streamQueryEvents({
                    deploymentId: input.query.deploymentId,
                    serviceId: input.query.serviceId,
                    projectId: input.query.projectId,
                    aggregateId: input.query.aggregateId,
                    eventType: input.query.eventType,
                    since: input.query.since?.toISOString(),
                    cursor: input.query.cursor,
                    replay: input.query.replay,
                    replayLimit: input.query.replayLimit,
                })
            })
    }

    @Implement(deploymentContract.streamsList)
    streamsList() {
        return procedure(deploymentContract.streamsList)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    listReadScope(input.query),
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listStreamDefinitions(input.query)
            })
    }

    @Implement(deploymentContract.streamFindById)
    streamFindById() {
        return procedure(deploymentContract.streamFindById)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { streamId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getStreamDefinitionById(
                    input.params.id
                )
            })
    }

    @Implement(deploymentContract.getTemplateProvenance)
    getTemplateProvenance() {
        return procedure(deploymentContract.getTemplateProvenance)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getTemplateProvenance(input.params.id)
            })
    }

    @Implement(deploymentContract.upsertTemplateProvenance)
    upsertTemplateProvenance() {
        return procedure(deploymentContract.upsertTemplateProvenance)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                // A provenance write names a deployment: the caller must be able to read it before changing it.
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.upsertTemplateProvenance(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.getTemplateProvenanceByRun)
    getTemplateProvenanceByRun() {
        return procedure(deploymentContract.getTemplateProvenanceByRun)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { runId: input.params.runId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getTemplateProvenanceByRun(
                    input.params.runId
                )
            })
    }

    @Implement(deploymentContract.createCompiledPlanSnapshot)
    createCompiledPlanSnapshot() {
        return procedure(deploymentContract.createCompiledPlanSnapshot)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.createCompiledPlanSnapshot(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.listCompiledPlanSnapshots)
    listCompiledPlanSnapshots() {
        return procedure(deploymentContract.listCompiledPlanSnapshots)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listCompiledPlanSnapshots(
                    input.params.id
                )
            })
    }

    @Implement(deploymentContract.getCompiledPlanSnapshot)
    getCompiledPlanSnapshot() {
        return procedure(deploymentContract.getCompiledPlanSnapshot)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { snapshotId: input.params.snapshotId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getCompiledPlanSnapshot(
                    input.params.snapshotId
                )
            })
    }

    @Implement(deploymentContract.getCompiledPlanSnapshotByRun)
    getCompiledPlanSnapshotByRun() {
        return procedure(deploymentContract.getCompiledPlanSnapshotByRun)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { runId: input.params.runId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getCompiledPlanSnapshotByRun(
                    input.params.runId
                )
            })
    }

    @Implement(deploymentContract.compilePlan)
    compilePlan() {
        return procedure(deploymentContract.compilePlan)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.serviceId, projectId: input.projectId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.compilePlan(input)
            })
    }

    @Implement(deploymentContract.compilePlanPreview)
    compilePlanPreview() {
        return procedure(deploymentContract.compilePlanPreview)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.serviceId, projectId: input.projectId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.compilePlan(input)
            })
    }

    @Implement(deploymentContract.compileRollbackEdges)
    compileRollbackEdges() {
        return procedure(deploymentContract.compileRollbackEdges)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.compileRollbackEdges(input)
            })
    }

    @Implement(deploymentContract.queueEnqueueJob)
    queueEnqueueJob() {
        return procedure(deploymentContract.queueEnqueueJob)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.enqueueQueueJob(input)
            })
    }

    @Implement(deploymentContract.queueClaimJobs)
    queueClaimJobs() {
        return procedure(deploymentContract.queueClaimJobs)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.claimQueueJobs(input)
            })
    }

    @Implement(deploymentContract.queueHeartbeatJob)
    queueHeartbeatJob() {
        return procedure(deploymentContract.queueHeartbeatJob)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.heartbeatQueueJob(
                    input.params.jobId,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.queueCompleteJob)
    queueCompleteJob() {
        return procedure(deploymentContract.queueCompleteJob)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.completeQueueJob(
                    input.params.jobId,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.queueFailJob)
    queueFailJob() {
        return procedure(deploymentContract.queueFailJob)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.failQueueJob(
                    input.params.jobId,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.queueFindJobById)
    queueFindJobById() {
        return procedure(deploymentContract.queueFindJobById)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { jobId: input.params.jobId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.findQueueJobById(input.params.jobId)
            })
    }

    @Implement(deploymentContract.queueListJobs)
    queueListJobs() {
        return procedure(deploymentContract.queueListJobs)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    {
                        deploymentId: input.query.deploymentId,
                        serviceId: input.query.serviceId,
                        projectId: input.query.projectId,
                    },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listQueueJobs(input.query)
            })
    }

    /**
     * The snapshot is platform-wide, like the unscoped queue list, so it takes the
     * platform-operator gate instead of a project scope.
     */
    @Implement(deploymentContract.queueConcurrency)
    queueConcurrency() {
        return procedure(deploymentContract.queueConcurrency)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* () {
                const queue = yield* DeploymentQueueLifecycle
                return yield* queue.projectConcurrencySnapshot()
            })
    }

    @Implement(deploymentContract.queueListDeadLetterJobs)
    queueListDeadLetterJobs() {
        return procedure(deploymentContract.queueListDeadLetterJobs)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.listDeadLetterJobs(input.query)
            })
    }

    @Implement(deploymentContract.queueFindDeadLetterJobById)
    queueFindDeadLetterJobById() {
        return procedure(deploymentContract.queueFindDeadLetterJobById)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deadLetterJobId: input.params.deadLetterJobId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.findDeadLetterJobById(
                    input.params.deadLetterJobId
                )
            })
    }

    @Implement(deploymentContract.queueReplayDeadLetterJob)
    queueReplayDeadLetterJob() {
        return procedure(deploymentContract.queueReplayDeadLetterJob)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.replayDeadLetterJob(input)
            })
    }

    @Implement(deploymentContract.listRetryPolicies)
    listRetryPolicies() {
        return procedure(deploymentContract.listRetryPolicies)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.listRetryPolicies(input.query)
            })
    }

    @Implement(deploymentContract.resolveRetryPolicy)
    resolveRetryPolicy() {
        return procedure(deploymentContract.resolveRetryPolicy)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.resolveRetryPolicy(input)
            })
    }

    @Implement(deploymentContract.updateRetryPolicy)
    updateRetryPolicy() {
        return procedure(deploymentContract.updateRetryPolicy)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                return yield* deployments.updateRetryPolicy(
                    input.params.policyId,
                    input.body,
                    callerId(context)
                )
            })
    }

    @Implement(deploymentContract.cancelExecution)
    cancelExecution() {
        return procedure(deploymentContract.cancelExecution)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.cancelExecution(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.resumeExecution)
    resumeExecution() {
        return procedure(deploymentContract.resumeExecution)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.resumeExecution(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.getExecutionCheckpoint)
    getExecutionCheckpoint() {
        return procedure(deploymentContract.getExecutionCheckpoint)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { deploymentId: input.params.id },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getExecutionCheckpoint(
                    input.params.id
                )
            })
    }

    @Implement(deploymentContract.getExecutionCheckpointByRun)
    getExecutionCheckpointByRun() {
        return procedure(deploymentContract.getExecutionCheckpointByRun)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { runId: input.params.runId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.getExecutionCheckpointByRun(
                    input.params.runId
                )
            })
    }

    @Implement(deploymentContract.emitNodeLifecycleEvent)
    emitNodeLifecycleEvent() {
        return procedure(deploymentContract.emitNodeLifecycleEvent)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.emitNodeLifecycleEvent(
                    input.params.runId,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.listNodeLifecycleEvents)
    listNodeLifecycleEvents() {
        return procedure(deploymentContract.listNodeLifecycleEvents)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { runId: input.params.runId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return yield* deployments.listNodeLifecycleEvents(
                    input.params.runId,
                    input.query
                )
            })
    }

    @Implement(deploymentContract.streamNodeLifecycleEvents)
    streamNodeLifecycleEvents() {
        return procedure(deploymentContract.streamNodeLifecycleEvents)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { runId: input.params.runId },
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return deployments.streamNodeLifecycleEvents({
                    runId: input.params.runId,
                    fromSequence: input.query.fromSequence,
                    replay: input.query.replay,
                    replayLimit: input.query.replayLimit,
                })
            })
    }

    @Implement(deploymentContract.listPhaseTransitions)
    listPhaseTransitions() {
        return procedure(deploymentContract.listPhaseTransitions)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.listPhaseTransitions(
                    input.query ?? {}
                )
            })
    }

    @Implement(deploymentContract.validatePhaseTransition)
    validatePhaseTransition() {
        return procedure(deploymentContract.validatePhaseTransition)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.validatePhaseTransition(input)
            })
    }

    @Implement(deploymentContract.applyPhaseTransition)
    applyPhaseTransition() {
        return procedure(deploymentContract.applyPhaseTransition)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentService
                return yield* deployments.applyPhaseTransition(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(deploymentContract.delete)
    delete() {
        return procedure(deploymentContract.delete)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                yield* deployments.deleteDeployment(
                    input.params.id,
                    callerId(context),
                    DeploymentController.resolvePlatformRole(context)
                )
                return { success: true }
            })
    }
}

/**
 * The project/service/deployment a list query is scoped to, when the caller
 * filtered by one. Built from the computed filter shape shared by the
 * deployment and stream list inputs.
 */
function listReadScope(input: { filter?: object } | undefined) {
    const filters = input?.filter as
        | Record<string, { operator?: string; value?: unknown } | undefined>
        | undefined
    const eq = (key: string): string | undefined => {
        const filter = filters?.[key]
        return filter?.operator === 'eq' && typeof filter.value === 'string'
            ? filter.value
            : undefined
    }
    // The services page reads one page's deployments with `serviceId: { in }`;
    // every named service must pass the same read check the `eq` form does.
    const serviceIds = (): readonly string[] | undefined => {
        const filter = filters?.serviceId
        if (filter?.operator !== 'in' || !Array.isArray(filter.value)) {
            return undefined
        }
        return filter.value.filter(
            (value): value is string => typeof value === 'string'
        )
    }
    return {
        projectId: eq('projectId'),
        serviceId: eq('serviceId'),
        serviceIds: serviceIds(),
        deploymentId: eq('deploymentId'),
    }
}
