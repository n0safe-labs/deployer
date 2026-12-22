import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { driftReconciliationContract } from '@deployer/fleet-contracts/modules/drift-reconciliation/contract'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster } from '@/core/access/fleet.resources'

import { DriftReconcileService } from './drift-reconcile.service'
import {
    DriftReconciliationConflictError,
    DriftReconciliationRefusedError,
} from './drift-reconciliation.errors'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** Translate the feature's custom refusals to their declared ORPC errors; standard errors map by kind. */
function mapDriftFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof DriftReconciliationRefusedError) {
                return new ORPCError('DRIFT_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        dependency: error.dependency,
                        reason: error.reason,
                        manualPath: error.manualPath,
                        reportId: error.reportId,
                        actionId: error.actionId,
                    },
                })
            }
            if (error instanceof DriftReconciliationConflictError) {
                return new ORPCError('DRIFT_CONFLICT', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        reason: error.reason,
                        policyId: error.policyId,
                    },
                })
            }
            return error
        })
    )
}

/**
 * I05 F3 — drift policies, persisted scans, reports and the action ledger.
 *
 * Reads: authenticated callers with platform `cluster:read`. Mutations
 * (policy set, pause/resume pause lease, manual scan): platform
 * `cluster:operate` plus the operator role ceiling. Tenant scope and actor are
 * derived from the authenticated context in the service, never from input.
 */
@Controller()
export class DriftReconciliationController {
    @Implement(driftReconciliationContract.getPolicy)
    getPolicy() {
        return procedure(driftReconciliationContract.getPolicy)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(
                    service.getPolicy(input.query.environment)
                )
            })
    }

    @Implement(driftReconciliationContract.listPolicies)
    listPolicies() {
        return procedure(driftReconciliationContract.listPolicies)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(
                    service.listPolicies(input.query ?? {})
                )
            })
    }

    @Implement(driftReconciliationContract.setPolicy)
    setPolicy() {
        return procedure(driftReconciliationContract.setPolicy)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(service.setPolicy(input))
            })
    }

    @Implement(driftReconciliationContract.pausePolicy)
    pausePolicy() {
        return procedure(driftReconciliationContract.pausePolicy)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(service.pausePolicy(input))
            })
    }

    @Implement(driftReconciliationContract.resumePolicy)
    resumePolicy() {
        return procedure(driftReconciliationContract.resumePolicy)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(service.resumePolicy(input))
            })
    }

    @Implement(driftReconciliationContract.scan)
    scan() {
        return procedure(driftReconciliationContract.scan)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(service.scan(input))
            })
    }

    @Implement(driftReconciliationContract.listReports)
    listReports() {
        return procedure(driftReconciliationContract.listReports)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(
                    service.listReports(input.query ?? {})
                )
            })
    }

    @Implement(driftReconciliationContract.getReport)
    getReport() {
        return procedure(driftReconciliationContract.getReport)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(
                    service.getReport(input.query.reportId)
                )
            })
    }

    @Implement(driftReconciliationContract.listActions)
    listActions() {
        return procedure(driftReconciliationContract.listActions)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DriftReconcileService
                return yield* mapDriftFailure(
                    service.listActions(input.query ?? {})
                )
            })
    }
}
