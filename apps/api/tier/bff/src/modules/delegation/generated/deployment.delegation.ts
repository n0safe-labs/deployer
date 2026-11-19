/**
 * GENERATED — the `deployment` surface, delegated to `runtime`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE, AND WHAT IS DECLARED INSTEAD ──────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * `accessDelegated(reason)` says exactly that to the boot audit: the decision belongs to
 * `runtime`, and this route is listed in the audit's delegated surface rather than in the
 * public one. It is a declaration, not an omission — an empty chain would make the BFF
 * unenforceable, which is what `AUTHZ-012` exists to remove.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).use(accessDelegated(…)).effect(...)`, the one
 * handler form the requirement audit understands. The registry is an Effect service
 * (`ServiceClients`), so a missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { deploymentContract } from '@deployer/runtime-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class DeploymentDelegationController {
    @Implement(deploymentContract.list)
    list() {
        return procedure(deploymentContract.list)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .list(input)
            })
    }

    @Implement(deploymentContract.redeployStatus)
    redeployStatus() {
        return procedure(deploymentContract.redeployStatus)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .redeployStatus(input)
            })
    }

    @Implement(deploymentContract.findById)
    findById() {
        return procedure(deploymentContract.findById)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .findById(input)
            })
    }

    @Implement(deploymentContract.listServicePreviews)
    listServicePreviews() {
        return procedure(deploymentContract.listServicePreviews)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listServicePreviews(input)
            })
    }

    @Implement(deploymentContract.promoteServicePreview)
    promoteServicePreview() {
        return procedure(deploymentContract.promoteServicePreview)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .promoteServicePreview(input)
            })
    }

    @Implement(deploymentContract.teardownPreview)
    teardownPreview() {
        return procedure(deploymentContract.teardownPreview)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .teardownPreview(input)
            })
    }

    @Implement(deploymentContract.deployPreviewRun)
    deployPreviewRun() {
        return procedure(deploymentContract.deployPreviewRun)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .deployPreviewRun(input)
            })
    }

    @Implement(deploymentContract.teardownPreviewRun)
    teardownPreviewRun() {
        return procedure(deploymentContract.teardownPreviewRun)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .teardownPreviewRun(input)
            })
    }

    @Implement(deploymentContract.reconcileOrphans)
    reconcileOrphans() {
        return procedure(deploymentContract.reconcileOrphans)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .reconcileOrphans(input)
            })
    }

    @Implement(deploymentContract.scale)
    scale() {
        return procedure(deploymentContract.scale)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .scale(input)
            })
    }

    @Implement(deploymentContract.deployHook)
    deployHook() {
        return procedure(deploymentContract.deployHook)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .deployHook(input)
            })
    }

    @Implement(deploymentContract.trigger)
    trigger() {
        return procedure(deploymentContract.trigger)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .trigger(input)
            })
    }

    @Implement(deploymentContract.triggerFromEvent)
    triggerFromEvent() {
        return procedure(deploymentContract.triggerFromEvent)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .triggerFromEvent(input)
            })
    }

    @Implement(deploymentContract.uploadBundle)
    uploadBundle() {
        return procedure(deploymentContract.uploadBundle)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .uploadBundle(input)
            })
    }

    @Implement(deploymentContract.cancel)
    cancel() {
        return procedure(deploymentContract.cancel)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .cancel(input)
            })
    }

    @Implement(deploymentContract.rollback)
    rollback() {
        return procedure(deploymentContract.rollback)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .rollback(input)
            })
    }

    @Implement(deploymentContract.getLogs)
    getLogs() {
        return procedure(deploymentContract.getLogs)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getLogs(input)
            })
    }

    @Implement(deploymentContract.downloadLogs)
    downloadLogs() {
        return procedure(deploymentContract.downloadLogs)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .downloadLogs(input)
            })
    }

    @Implement(deploymentContract.delete)
    delete() {
        return procedure(deploymentContract.delete)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .delete(input)
            })
    }

    @Implement(deploymentContract.stream)
    stream() {
        return procedure(deploymentContract.stream)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .stream(input)
            })
    }

    @Implement(deploymentContract.streamService)
    streamService() {
        return procedure(deploymentContract.streamService)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamService(input)
            })
    }

    @Implement(deploymentContract.streamQuery)
    streamQuery() {
        return procedure(deploymentContract.streamQuery)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamQuery(input)
            })
    }

    @Implement(deploymentContract.streamsList)
    streamsList() {
        return procedure(deploymentContract.streamsList)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamsList(input)
            })
    }

    @Implement(deploymentContract.streamFindById)
    streamFindById() {
        return procedure(deploymentContract.streamFindById)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamFindById(input)
            })
    }

    @Implement(deploymentContract.retry)
    retry() {
        return procedure(deploymentContract.retry)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .retry(input)
            })
    }

    @Implement(deploymentContract.probeHealth)
    probeHealth() {
        return procedure(deploymentContract.probeHealth)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .probeHealth(input)
            })
    }

    @Implement(deploymentContract.getApproval)
    getApproval() {
        return procedure(deploymentContract.getApproval)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getApproval(input)
            })
    }

    @Implement(deploymentContract.listPendingApprovals)
    listPendingApprovals() {
        return procedure(deploymentContract.listPendingApprovals)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listPendingApprovals(input)
            })
    }

    @Implement(deploymentContract.approve)
    approve() {
        return procedure(deploymentContract.approve)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .approve(input)
            })
    }

    @Implement(deploymentContract.reject)
    reject() {
        return procedure(deploymentContract.reject)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .reject(input)
            })
    }

    @Implement(deploymentContract.getRollbackHistory)
    getRollbackHistory() {
        return procedure(deploymentContract.getRollbackHistory)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getRollbackHistory(input)
            })
    }

    @Implement(deploymentContract.getTemplateProvenance)
    getTemplateProvenance() {
        return procedure(deploymentContract.getTemplateProvenance)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getTemplateProvenance(input)
            })
    }

    @Implement(deploymentContract.upsertTemplateProvenance)
    upsertTemplateProvenance() {
        return procedure(deploymentContract.upsertTemplateProvenance)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .upsertTemplateProvenance(input)
            })
    }

    @Implement(deploymentContract.getTemplateProvenanceByRun)
    getTemplateProvenanceByRun() {
        return procedure(deploymentContract.getTemplateProvenanceByRun)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getTemplateProvenanceByRun(input)
            })
    }

    @Implement(deploymentContract.createCompiledPlanSnapshot)
    createCompiledPlanSnapshot() {
        return procedure(deploymentContract.createCompiledPlanSnapshot)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .createCompiledPlanSnapshot(input)
            })
    }

    @Implement(deploymentContract.listCompiledPlanSnapshots)
    listCompiledPlanSnapshots() {
        return procedure(deploymentContract.listCompiledPlanSnapshots)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listCompiledPlanSnapshots(input)
            })
    }

    @Implement(deploymentContract.getCompiledPlanSnapshot)
    getCompiledPlanSnapshot() {
        return procedure(deploymentContract.getCompiledPlanSnapshot)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getCompiledPlanSnapshot(input)
            })
    }

    @Implement(deploymentContract.getCompiledPlanSnapshotByRun)
    getCompiledPlanSnapshotByRun() {
        return procedure(deploymentContract.getCompiledPlanSnapshotByRun)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getCompiledPlanSnapshotByRun(input)
            })
    }

    @Implement(deploymentContract.compilePlan)
    compilePlan() {
        return procedure(deploymentContract.compilePlan)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .compilePlan(input)
            })
    }

    @Implement(deploymentContract.compilePlanPreview)
    compilePlanPreview() {
        return procedure(deploymentContract.compilePlanPreview)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .compilePlanPreview(input)
            })
    }

    @Implement(deploymentContract.compileRollbackEdges)
    compileRollbackEdges() {
        return procedure(deploymentContract.compileRollbackEdges)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .compileRollbackEdges(input)
            })
    }

    @Implement(deploymentContract.queueEnqueueJob)
    queueEnqueueJob() {
        return procedure(deploymentContract.queueEnqueueJob)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueEnqueueJob(input)
            })
    }

    @Implement(deploymentContract.queueClaimJobs)
    queueClaimJobs() {
        return procedure(deploymentContract.queueClaimJobs)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueClaimJobs(input)
            })
    }

    @Implement(deploymentContract.queueHeartbeatJob)
    queueHeartbeatJob() {
        return procedure(deploymentContract.queueHeartbeatJob)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueHeartbeatJob(input)
            })
    }

    @Implement(deploymentContract.queueCompleteJob)
    queueCompleteJob() {
        return procedure(deploymentContract.queueCompleteJob)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueCompleteJob(input)
            })
    }

    @Implement(deploymentContract.queueFailJob)
    queueFailJob() {
        return procedure(deploymentContract.queueFailJob)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueFailJob(input)
            })
    }

    @Implement(deploymentContract.queueFindJobById)
    queueFindJobById() {
        return procedure(deploymentContract.queueFindJobById)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueFindJobById(input)
            })
    }

    @Implement(deploymentContract.queueListJobs)
    queueListJobs() {
        return procedure(deploymentContract.queueListJobs)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueListJobs(input)
            })
    }

    @Implement(deploymentContract.queueListDeadLetterJobs)
    queueListDeadLetterJobs() {
        return procedure(deploymentContract.queueListDeadLetterJobs)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueListDeadLetterJobs(input)
            })
    }

    @Implement(deploymentContract.queueFindDeadLetterJobById)
    queueFindDeadLetterJobById() {
        return procedure(deploymentContract.queueFindDeadLetterJobById)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueFindDeadLetterJobById(input)
            })
    }

    @Implement(deploymentContract.queueReplayDeadLetterJob)
    queueReplayDeadLetterJob() {
        return procedure(deploymentContract.queueReplayDeadLetterJob)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueReplayDeadLetterJob(input)
            })
    }

    @Implement(deploymentContract.listRetryPolicies)
    listRetryPolicies() {
        return procedure(deploymentContract.listRetryPolicies)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listRetryPolicies(input)
            })
    }

    @Implement(deploymentContract.resolveRetryPolicy)
    resolveRetryPolicy() {
        return procedure(deploymentContract.resolveRetryPolicy)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .resolveRetryPolicy(input)
            })
    }

    @Implement(deploymentContract.cancelExecution)
    cancelExecution() {
        return procedure(deploymentContract.cancelExecution)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .cancelExecution(input)
            })
    }

    @Implement(deploymentContract.resumeExecution)
    resumeExecution() {
        return procedure(deploymentContract.resumeExecution)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .resumeExecution(input)
            })
    }

    @Implement(deploymentContract.getExecutionCheckpoint)
    getExecutionCheckpoint() {
        return procedure(deploymentContract.getExecutionCheckpoint)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getExecutionCheckpoint(input)
            })
    }

    @Implement(deploymentContract.getExecutionCheckpointByRun)
    getExecutionCheckpointByRun() {
        return procedure(deploymentContract.getExecutionCheckpointByRun)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getExecutionCheckpointByRun(input)
            })
    }

    @Implement(deploymentContract.emitNodeLifecycleEvent)
    emitNodeLifecycleEvent() {
        return procedure(deploymentContract.emitNodeLifecycleEvent)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .emitNodeLifecycleEvent(input)
            })
    }

    @Implement(deploymentContract.listNodeLifecycleEvents)
    listNodeLifecycleEvents() {
        return procedure(deploymentContract.listNodeLifecycleEvents)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listNodeLifecycleEvents(input)
            })
    }

    @Implement(deploymentContract.streamNodeLifecycleEvents)
    streamNodeLifecycleEvents() {
        return procedure(deploymentContract.streamNodeLifecycleEvents)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamNodeLifecycleEvents(input)
            })
    }

    @Implement(deploymentContract.listPhaseTransitions)
    listPhaseTransitions() {
        return procedure(deploymentContract.listPhaseTransitions)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listPhaseTransitions(input)
            })
    }

    @Implement(deploymentContract.validatePhaseTransition)
    validatePhaseTransition() {
        return procedure(deploymentContract.validatePhaseTransition)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .validatePhaseTransition(input)
            })
    }

    @Implement(deploymentContract.applyPhaseTransition)
    applyPhaseTransition() {
        return procedure(deploymentContract.applyPhaseTransition)
            .use(
                accessDelegated(
                    'runtime decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .applyPhaseTransition(input)
            })
    }
}
