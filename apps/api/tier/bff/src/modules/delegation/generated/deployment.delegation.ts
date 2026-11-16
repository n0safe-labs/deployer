/**
 * GENERATED — the `deployment` surface, delegated to `runtime`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE ────────────────────────────────────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).effect(...)`, the one handler form the
 * requirement audit understands. The registry is an Effect service (`ServiceClients`), so a
 * missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { deploymentContract } from '@deployer/runtime-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class DeploymentDelegationController {
    @Implement(deploymentContract.list)
    list() {
        return procedure(deploymentContract.list).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .list(input)
        })
    }

    @Implement(deploymentContract.findById)
    findById() {
        return procedure(deploymentContract.findById).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .findById(input)
        })
    }

    @Implement(deploymentContract.listServicePreviews)
    listServicePreviews() {
        return procedure(deploymentContract.listServicePreviews).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listServicePreviews(input)
            }
        )
    }

    @Implement(deploymentContract.promoteServicePreview)
    promoteServicePreview() {
        return procedure(deploymentContract.promoteServicePreview).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .promoteServicePreview(input)
            }
        )
    }

    @Implement(deploymentContract.reconcileOrphans)
    reconcileOrphans() {
        return procedure(deploymentContract.reconcileOrphans).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .reconcileOrphans(input)
            }
        )
    }

    @Implement(deploymentContract.scale)
    scale() {
        return procedure(deploymentContract.scale).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .scale(input)
        })
    }

    @Implement(deploymentContract.trigger)
    trigger() {
        return procedure(deploymentContract.trigger).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .trigger(input)
        })
    }

    @Implement(deploymentContract.triggerFromEvent)
    triggerFromEvent() {
        return procedure(deploymentContract.triggerFromEvent).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .triggerFromEvent(input)
            }
        )
    }

    @Implement(deploymentContract.uploadBundle)
    uploadBundle() {
        return procedure(deploymentContract.uploadBundle).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .uploadBundle(input)
        })
    }

    @Implement(deploymentContract.cancel)
    cancel() {
        return procedure(deploymentContract.cancel).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .cancel(input)
        })
    }

    @Implement(deploymentContract.rollback)
    rollback() {
        return procedure(deploymentContract.rollback).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .rollback(input)
        })
    }

    @Implement(deploymentContract.getLogs)
    getLogs() {
        return procedure(deploymentContract.getLogs).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .getLogs(input)
        })
    }

    @Implement(deploymentContract.delete)
    delete() {
        return procedure(deploymentContract.delete).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .delete(input)
        })
    }

    @Implement(deploymentContract.stream)
    stream() {
        return procedure(deploymentContract.stream).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .stream(input)
        })
    }

    @Implement(deploymentContract.streamService)
    streamService() {
        return procedure(deploymentContract.streamService).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .streamService(input)
        })
    }

    @Implement(deploymentContract.streamQuery)
    streamQuery() {
        return procedure(deploymentContract.streamQuery).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .streamQuery(input)
        })
    }

    @Implement(deploymentContract.streamsList)
    streamsList() {
        return procedure(deploymentContract.streamsList).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .streamsList(input)
        })
    }

    @Implement(deploymentContract.streamFindById)
    streamFindById() {
        return procedure(deploymentContract.streamFindById).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .streamFindById(input)
        })
    }

    @Implement(deploymentContract.retry)
    retry() {
        return procedure(deploymentContract.retry).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .retry(input)
        })
    }

    @Implement(deploymentContract.getRollbackHistory)
    getRollbackHistory() {
        return procedure(deploymentContract.getRollbackHistory).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getRollbackHistory(input)
            }
        )
    }

    @Implement(deploymentContract.getTemplateProvenance)
    getTemplateProvenance() {
        return procedure(deploymentContract.getTemplateProvenance).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getTemplateProvenance(input)
            }
        )
    }

    @Implement(deploymentContract.upsertTemplateProvenance)
    upsertTemplateProvenance() {
        return procedure(deploymentContract.upsertTemplateProvenance).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .upsertTemplateProvenance(input)
            }
        )
    }

    @Implement(deploymentContract.getTemplateProvenanceByRun)
    getTemplateProvenanceByRun() {
        return procedure(deploymentContract.getTemplateProvenanceByRun).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getTemplateProvenanceByRun(input)
            }
        )
    }

    @Implement(deploymentContract.createCompiledPlanSnapshot)
    createCompiledPlanSnapshot() {
        return procedure(deploymentContract.createCompiledPlanSnapshot).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .createCompiledPlanSnapshot(input)
            }
        )
    }

    @Implement(deploymentContract.listCompiledPlanSnapshots)
    listCompiledPlanSnapshots() {
        return procedure(deploymentContract.listCompiledPlanSnapshots).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listCompiledPlanSnapshots(input)
            }
        )
    }

    @Implement(deploymentContract.getCompiledPlanSnapshot)
    getCompiledPlanSnapshot() {
        return procedure(deploymentContract.getCompiledPlanSnapshot).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getCompiledPlanSnapshot(input)
            }
        )
    }

    @Implement(deploymentContract.getCompiledPlanSnapshotByRun)
    getCompiledPlanSnapshotByRun() {
        return procedure(
            deploymentContract.getCompiledPlanSnapshotByRun
        ).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .getCompiledPlanSnapshotByRun(input)
        })
    }

    @Implement(deploymentContract.compilePlan)
    compilePlan() {
        return procedure(deploymentContract.compilePlan).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .compilePlan(input)
        })
    }

    @Implement(deploymentContract.compilePlanPreview)
    compilePlanPreview() {
        return procedure(deploymentContract.compilePlanPreview).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .compilePlanPreview(input)
            }
        )
    }

    @Implement(deploymentContract.compileRollbackEdges)
    compileRollbackEdges() {
        return procedure(deploymentContract.compileRollbackEdges).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .compileRollbackEdges(input)
            }
        )
    }

    @Implement(deploymentContract.queueEnqueueJob)
    queueEnqueueJob() {
        return procedure(deploymentContract.queueEnqueueJob).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .queueEnqueueJob(input)
        })
    }

    @Implement(deploymentContract.queueClaimJobs)
    queueClaimJobs() {
        return procedure(deploymentContract.queueClaimJobs).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .queueClaimJobs(input)
        })
    }

    @Implement(deploymentContract.queueHeartbeatJob)
    queueHeartbeatJob() {
        return procedure(deploymentContract.queueHeartbeatJob).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueHeartbeatJob(input)
            }
        )
    }

    @Implement(deploymentContract.queueCompleteJob)
    queueCompleteJob() {
        return procedure(deploymentContract.queueCompleteJob).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueCompleteJob(input)
            }
        )
    }

    @Implement(deploymentContract.queueFailJob)
    queueFailJob() {
        return procedure(deploymentContract.queueFailJob).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .queueFailJob(input)
        })
    }

    @Implement(deploymentContract.queueFindJobById)
    queueFindJobById() {
        return procedure(deploymentContract.queueFindJobById).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueFindJobById(input)
            }
        )
    }

    @Implement(deploymentContract.queueListJobs)
    queueListJobs() {
        return procedure(deploymentContract.queueListJobs).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .queueListJobs(input)
        })
    }

    @Implement(deploymentContract.queueListDeadLetterJobs)
    queueListDeadLetterJobs() {
        return procedure(deploymentContract.queueListDeadLetterJobs).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueListDeadLetterJobs(input)
            }
        )
    }

    @Implement(deploymentContract.queueFindDeadLetterJobById)
    queueFindDeadLetterJobById() {
        return procedure(deploymentContract.queueFindDeadLetterJobById).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueFindDeadLetterJobById(input)
            }
        )
    }

    @Implement(deploymentContract.queueReplayDeadLetterJob)
    queueReplayDeadLetterJob() {
        return procedure(deploymentContract.queueReplayDeadLetterJob).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .queueReplayDeadLetterJob(input)
            }
        )
    }

    @Implement(deploymentContract.listRetryPolicies)
    listRetryPolicies() {
        return procedure(deploymentContract.listRetryPolicies).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listRetryPolicies(input)
            }
        )
    }

    @Implement(deploymentContract.resolveRetryPolicy)
    resolveRetryPolicy() {
        return procedure(deploymentContract.resolveRetryPolicy).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .resolveRetryPolicy(input)
            }
        )
    }

    @Implement(deploymentContract.cancelExecution)
    cancelExecution() {
        return procedure(deploymentContract.cancelExecution).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .cancelExecution(input)
        })
    }

    @Implement(deploymentContract.resumeExecution)
    resumeExecution() {
        return procedure(deploymentContract.resumeExecution).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', deploymentContract)
                .resumeExecution(input)
        })
    }

    @Implement(deploymentContract.getExecutionCheckpoint)
    getExecutionCheckpoint() {
        return procedure(deploymentContract.getExecutionCheckpoint).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getExecutionCheckpoint(input)
            }
        )
    }

    @Implement(deploymentContract.getExecutionCheckpointByRun)
    getExecutionCheckpointByRun() {
        return procedure(deploymentContract.getExecutionCheckpointByRun).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .getExecutionCheckpointByRun(input)
            }
        )
    }

    @Implement(deploymentContract.emitNodeLifecycleEvent)
    emitNodeLifecycleEvent() {
        return procedure(deploymentContract.emitNodeLifecycleEvent).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .emitNodeLifecycleEvent(input)
            }
        )
    }

    @Implement(deploymentContract.listNodeLifecycleEvents)
    listNodeLifecycleEvents() {
        return procedure(deploymentContract.listNodeLifecycleEvents).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listNodeLifecycleEvents(input)
            }
        )
    }

    @Implement(deploymentContract.streamNodeLifecycleEvents)
    streamNodeLifecycleEvents() {
        return procedure(deploymentContract.streamNodeLifecycleEvents).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .streamNodeLifecycleEvents(input)
            }
        )
    }

    @Implement(deploymentContract.listPhaseTransitions)
    listPhaseTransitions() {
        return procedure(deploymentContract.listPhaseTransitions).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .listPhaseTransitions(input)
            }
        )
    }

    @Implement(deploymentContract.validatePhaseTransition)
    validatePhaseTransition() {
        return procedure(deploymentContract.validatePhaseTransition).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .validatePhaseTransition(input)
            }
        )
    }

    @Implement(deploymentContract.applyPhaseTransition)
    applyPhaseTransition() {
        return procedure(deploymentContract.applyPhaseTransition).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', deploymentContract)
                    .applyPhaseTransition(input)
            }
        )
    }
}
