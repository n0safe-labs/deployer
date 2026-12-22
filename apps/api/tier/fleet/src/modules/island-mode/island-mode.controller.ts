import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { islandModeContract } from '@deployer/fleet-contracts/modules/island-mode/contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { Mesh } from '@/core/access/fleet.resources'

import {
    IslandLastGoodIngressUnavailable,
    IslandModeRefusal,
    IslandStatusUnavailable,
    IslandTransitionPersistFailed,
} from './island-mode.errors'
import { IslandMode } from './island-mode.service'

/** Translate island-mode typed refusals to their declared ORPC errors. */
function mapIslandFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof IslandModeRefusal) {
                return new ORPCError('ISLAND_MODE_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        mutation: error.mutation,
                        state: error.state,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                    },
                })
            }
            if (error instanceof IslandLastGoodIngressUnavailable) {
                const options = standardErrorOptions(
                    'dependency_missing',
                    error.publicMessage()
                )
                return new ORPCError('FAILED_DEPENDENCY', {
                    status: options.status,
                    message: options.message,
                    data: {
                        ...options.data,
                        lane: error.lane,
                        kind: error.detailKind,
                        manualPath: error.manualPath,
                    },
                })
            }
            if (
                error instanceof IslandStatusUnavailable ||
                error instanceof IslandTransitionPersistFailed
            ) {
                return new ORPCError(
                    'FAILED_DEPENDENCY',
                    standardErrorOptions(
                        'dependency_missing',
                        error.publicMessage()
                    )
                )
            }
            return error
        })
    )
}

/**
 * Island mode status, last-good ingress cache and Swarm mutation guard preview.
 *
 * Every read requires `mesh:read`; caching the last-good ingress config requires
 * `mesh:operate`. The controller maps errors only; the service owns detection,
 * transition persistence, refusal policy and cache validation.
 */
@Controller()
export class IslandModeController {
    @Implement(islandModeContract.status)
    status() {
        return procedure(islandModeContract.status)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* IslandMode
                return yield* mapIslandFailure(
                    service.statusView({
                        organizationId: currentOrganizationId(),
                        nodeId: input.params.nodeId,
                    })
                )
            })
    }

    @Implement(islandModeContract.lastGoodIngress)
    lastGoodIngress() {
        return procedure(islandModeContract.lastGoodIngress)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* IslandMode
                return yield* mapIslandFailure(
                    service.lastGoodIngress(input.query.lane)
                )
            })
    }

    @Implement(islandModeContract.lastGoodIngressStatus)
    lastGoodIngressStatus() {
        return procedure(islandModeContract.lastGoodIngressStatus)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* IslandMode
                const view = yield* mapIslandFailure(
                    service.statusView({
                        organizationId: currentOrganizationId(),
                        nodeId: input.params.nodeId,
                        lane: input.query.lane,
                    })
                )
                return view.lastGoodIngress
            })
    }

    @Implement(islandModeContract.cacheLastGoodIngress)
    cacheLastGoodIngress() {
        return procedure(islandModeContract.cacheLastGoodIngress)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* IslandMode
                return yield* mapIslandFailure(
                    service.cacheLastGoodIngress(input.body)
                )
            })
    }

    @Implement(islandModeContract.swarmGuard)
    swarmGuard() {
        return procedure(islandModeContract.swarmGuard)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* IslandMode
                return yield* mapIslandFailure(
                    service.previewSwarmMutation({
                        organizationId: currentOrganizationId(),
                        nodeId: input.params.nodeId,
                        mutation: input.body.mutation,
                    })
                )
            })
    }
}
