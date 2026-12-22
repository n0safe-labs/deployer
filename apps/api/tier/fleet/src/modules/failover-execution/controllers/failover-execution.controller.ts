import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { failoverExecutionContract } from '@deployer/fleet-contracts/modules/failover-execution/contract'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster } from '../../../core/access/fleet.resources'
import {
    FailoverExecutionConflictError,
    FailoverPreflightRefusedError,
} from '../failover-execution.errors'
import { FailoverExecutionService } from '../failover-execution.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** Translate the feature's custom refusals to their declared ORPC errors; standard errors map by kind. */
function mapFailoverFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof FailoverPreflightRefusedError) {
                return new ORPCError('FAILOVER_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                        executionId: error.executionId,
                    },
                })
            }
            if (error instanceof FailoverExecutionConflictError) {
                return new ORPCError('FAILOVER_CONFLICT', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        reason: error.reason,
                        existingExecutionId: error.existingExecutionId,
                        existingDrillId: error.existingDrillId ?? null,
                    },
                })
            }
            return error
        })
    )
}

/**
 * H09 F1 — multi-region failover execution and game-day drills.
 *
 * Reads: authenticated callers with the platform `cluster:read` capability.
 * Mutations (create/start/resume/rollback and drill create/run): platform
 * cluster:operate + operator role ceiling, matching the existing cluster
 * failover planning surface. Tenant scope and actor identity are derived from
 * the authenticated context in the service, never accepted from the body.
 */
@Controller()
export class FailoverExecutionController {
    @Implement(failoverExecutionContract.create)
    create() {
        return procedure(failoverExecutionContract.create)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.create(input))
            })
    }

    @Implement(failoverExecutionContract.start)
    start() {
        return procedure(failoverExecutionContract.start)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.start(input))
            })
    }

    @Implement(failoverExecutionContract.resume)
    resume() {
        return procedure(failoverExecutionContract.resume)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.resume(input))
            })
    }

    @Implement(failoverExecutionContract.rollback)
    rollback() {
        return procedure(failoverExecutionContract.rollback)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.rollback(input))
            })
    }

    @Implement(failoverExecutionContract.list)
    list() {
        return procedure(failoverExecutionContract.list)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(
                    service.list(input.query ?? {})
                )
            })
    }

    @Implement(failoverExecutionContract.get)
    get() {
        return procedure(failoverExecutionContract.get)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(
                    service.get(input.query.executionId)
                )
            })
    }

    @Implement(failoverExecutionContract.createDrill)
    createDrill() {
        return procedure(failoverExecutionContract.createDrill)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.createDrill(input))
            })
    }

    @Implement(failoverExecutionContract.runDrill)
    runDrill() {
        return procedure(failoverExecutionContract.runDrill)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(service.runDrill(input))
            })
    }

    @Implement(failoverExecutionContract.listDrills)
    listDrills() {
        return procedure(failoverExecutionContract.listDrills)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(
                    service.listDrills(input.query ?? {})
                )
            })
    }

    @Implement(failoverExecutionContract.getDrill)
    getDrill() {
        return procedure(failoverExecutionContract.getDrill)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* mapFailoverFailure(
                    service.getDrill(input.query.drillId)
                )
            })
    }
}
