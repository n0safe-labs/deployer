import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { schemaCompatibilityContract } from '@deployer/fleet-contracts/modules/schema-compatibility/contract'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster } from '../../../core/access/fleet.resources'
import {
    SchemaCompatibilityConflict,
    SchemaCompatibilityDependency,
    SchemaCompatibilityRefused,
    SchemaCompatibilityValidation,
} from '../schema-compatibility.errors'
import { SchemaCompatibilityService } from '../schema-compatibility.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

function mapSchemaCompatibilityFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof SchemaCompatibilityRefused) {
                return new ORPCError('SCHEMA_COMPATIBILITY_REFUSED', {
                    message: error.publicMessage(),
                    data: {
                        code: error.code,
                        reason: error.reason,
                        ...(error.dependency === undefined
                            ? {}
                            : { dependency: error.dependency }),
                        ...(error.manualPath === undefined
                            ? {}
                            : { manualPath: error.manualPath }),
                    },
                })
            }
            if (error instanceof SchemaCompatibilityConflict) {
                return new ORPCError(
                    'CONFLICT',
                    standardErrorOptions('conflict', error.publicMessage())
                )
            }
            if (error instanceof SchemaCompatibilityValidation) {
                return new ORPCError(
                    'BAD_REQUEST',
                    standardErrorOptions('validation', error.publicMessage())
                )
            }
            if (error instanceof SchemaCompatibilityDependency) {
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
 * I06 Feature 3 — schema compatibility, consensus and join/readiness/upgrade
 * refusals. Mutations require the platform cluster:operate capability and an
 * operator role ceiling; matrix/status are cluster reads.
 */
@Controller()
export class SchemaCompatibilityController {
    @Implement(schemaCompatibilityContract.schemaCompatibilityReport)
    schemaCompatibilityReport() {
        return procedure(schemaCompatibilityContract.schemaCompatibilityReport)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.reportNodeSchemaVersion(input)
                )
            })
    }

    @Implement(
        schemaCompatibilityContract.schemaCompatibilityRecomputeConsensus
    )
    schemaCompatibilityRecomputeConsensus() {
        return procedure(
            schemaCompatibilityContract.schemaCompatibilityRecomputeConsensus
        )
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.recomputeConsensus(input)
                )
            })
    }

    @Implement(schemaCompatibilityContract.schemaCompatibilityCheckJoin)
    schemaCompatibilityCheckJoin() {
        return procedure(
            schemaCompatibilityContract.schemaCompatibilityCheckJoin
        )
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.checkJoin(input)
                )
            })
    }

    @Implement(schemaCompatibilityContract.schemaCompatibilityCheckReadiness)
    schemaCompatibilityCheckReadiness() {
        return procedure(
            schemaCompatibilityContract.schemaCompatibilityCheckReadiness
        )
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.checkReadiness(input)
                )
            })
    }

    @Implement(schemaCompatibilityContract.schemaCompatibilityCheckUpgrade)
    schemaCompatibilityCheckUpgrade() {
        return procedure(
            schemaCompatibilityContract.schemaCompatibilityCheckUpgrade
        )
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.checkUpgrade(input)
                )
            })
    }

    @Implement(schemaCompatibilityContract.schemaCompatibilityMatrix)
    schemaCompatibilityMatrix() {
        return procedure(schemaCompatibilityContract.schemaCompatibilityMatrix)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* mapSchemaCompatibilityFailure(
                    service.matrix(input.query ?? {})
                )
            })
    }

    @Implement(schemaCompatibilityContract.schemaCompatibilityStatus)
    schemaCompatibilityStatus() {
        return (
            procedure(schemaCompatibilityContract.schemaCompatibilityStatus)
                .use(requireAuth())
                // ponytail: the status contract declares no input schema; remove the cast once it declares `.input(z.object({}))`.
                .use(accessRequired(Cluster.can('read')) as never)
                .effect(function* () {
                    const service = yield* SchemaCompatibilityService
                    return yield* mapSchemaCompatibilityFailure(
                        service.status()
                    )
                })
        )
    }
}
