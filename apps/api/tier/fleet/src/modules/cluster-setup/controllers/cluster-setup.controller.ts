import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { clusterSetupContract } from '@deployer/fleet-contracts/modules/cluster-setup/contract'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster } from '../../../core/access/fleet.resources'
import {
    ClusterSetupConflictError,
    ClusterSetupDependencyError,
    ClusterSetupRefusedError,
    CLUSTER_SETUP_MANUAL_PATH,
} from '../cluster-setup.errors'
import { ClusterSetupService } from '../cluster-setup.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** Translate the feature's custom refusals/conflicts to their declared ORPC errors; standard errors map by kind. */
function mapClusterSetupFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof ClusterSetupRefusedError) {
                return new ORPCError('CLUSTER_SETUP_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        dependency: error.dependency ?? 'cluster-spec',
                        reason: error.reason,
                        manualPath:
                            error.manualPath ?? CLUSTER_SETUP_MANUAL_PATH,
                    },
                })
            }
            if (error instanceof ClusterSetupDependencyError) {
                return new ORPCError('CLUSTER_SETUP_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath:
                            error.manualPath ?? CLUSTER_SETUP_MANUAL_PATH,
                    },
                })
            }
            if (error instanceof ClusterSetupConflictError) {
                return new ORPCError('CLUSTER_SETUP_CONFLICT', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        reason: error.reason,
                        currentRevision: error.currentRevision ?? null,
                    },
                })
            }
            return error
        })
    )
}

/**
 * I06 F1 — persisted cluster setup spec revisions and signed one-time join
 * capabilities.
 *
 * Platform-scoped: reads need an authenticated caller with the platform
 * `cluster:read` capability; mutations need `cluster:operate` plus the
 * operator platform role ceiling (`superAdmin`, `admin`, `operator`). Actor and
 * tenant are never accepted from input: the service reads `CurrentActor`, and
 * the rows carry no organization id.
 */
@Controller()
export class ClusterSetupController {
    @Implement(clusterSetupContract.getSpec)
    getSpec() {
        return procedure(clusterSetupContract.getSpec)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.getSpec(input.query ?? {})
                )
            })
    }

    @Implement(clusterSetupContract.reviseSpec)
    reviseSpec() {
        return procedure(clusterSetupContract.reviseSpec)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(service.reviseSpec(input))
            })
    }

    @Implement(clusterSetupContract.listRevisions)
    listRevisions() {
        return procedure(clusterSetupContract.listRevisions)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.listRevisions(input.query ?? {})
                )
            })
    }

    @Implement(clusterSetupContract.issueJoinCode)
    issueJoinCode() {
        return procedure(clusterSetupContract.issueJoinCode)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.issueJoinCode(input)
                )
            })
    }

    @Implement(clusterSetupContract.previewJoinCode)
    previewJoinCode() {
        return procedure(clusterSetupContract.previewJoinCode)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.previewJoinCode(input)
                )
            })
    }

    @Implement(clusterSetupContract.redeemJoinCode)
    redeemJoinCode() {
        return procedure(clusterSetupContract.redeemJoinCode)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.redeemJoinCode(input)
                )
            })
    }

    @Implement(clusterSetupContract.revokeJoinCode)
    revokeJoinCode() {
        return procedure(clusterSetupContract.revokeJoinCode)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* mapClusterSetupFailure(
                    service.revokeJoinCode(input)
                )
            })
    }
}
