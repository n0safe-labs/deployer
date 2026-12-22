import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { safeFaultDrillsContract } from '@deployer/fleet-contracts/modules/game-day-drills/contract'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster } from '../../../core/access/fleet.resources'
import {
    SafeFaultDrillConflictError,
    SafeFaultDrillRefusedError,
    SafeFaultPortUnavailableError,
} from '../game-day-drills.errors'
import { SafeFaultDrillsService } from '../game-day-drills.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** Translate the feature's custom refusals to their declared ORPC errors; standard errors map by kind. */
function mapSafeFaultFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof SafeFaultDrillRefusedError) {
                return new ORPCError('SAFE_FAULT_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                        drillId: error.drillId,
                    },
                })
            }
            if (error instanceof SafeFaultDrillConflictError) {
                return new ORPCError('SAFE_FAULT_CONFLICT', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        reason: error.reason,
                        existingStatus: error.existingStatus ?? null,
                    },
                })
            }
            if (error instanceof SafeFaultPortUnavailableError) {
                return new ORPCError('SAFE_FAULT_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: 'fault_port_unavailable',
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                        drillId: null,
                    },
                })
            }
            return error
        })
    )
}

/**
 * I06 F4 — safe-fault game day drills.
 *
 * Reads: authenticated callers with the platform `cluster:read` capability.
 * Mutations (create/start/abort): platform cluster:operate + operator role
 * ceiling, matching the existing cluster failover surface. Tenant scope and
 * actor identity are derived from the authenticated context in the service,
 * never accepted from the body.
 */
@Controller()
export class GameDayDrillsController {
    @Implement(safeFaultDrillsContract.catalogue)
    catalogue() {
        return procedure(safeFaultDrillsContract.catalogue)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(service.catalogue())
            })
    }

    @Implement(safeFaultDrillsContract.create)
    create() {
        return procedure(safeFaultDrillsContract.create)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(service.create(input))
            })
    }

    @Implement(safeFaultDrillsContract.start)
    start() {
        return procedure(safeFaultDrillsContract.start)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(service.start(input))
            })
    }

    @Implement(safeFaultDrillsContract.abort)
    abort() {
        return procedure(safeFaultDrillsContract.abort)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(service.abort(input))
            })
    }

    @Implement(safeFaultDrillsContract.get)
    get() {
        return procedure(safeFaultDrillsContract.get)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(
                    service.get(input.query.drillId)
                )
            })
    }

    @Implement(safeFaultDrillsContract.list)
    list() {
        return procedure(safeFaultDrillsContract.list)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(
                    service.list(input.query ?? {})
                )
            })
    }

    @Implement(safeFaultDrillsContract.report)
    report() {
        return procedure(safeFaultDrillsContract.report)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* SafeFaultDrillsService
                return yield* mapSafeFaultFailure(
                    service.report(input.query.drillId)
                )
            })
    }
}
