import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffSchemaCompatibilityContract } from '@deployer/bff-contracts/modules/schema-compatibility/contract'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SchemaCompatibilityService } from '../schema-compatibility.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the fleet service owns schema compatibility state, derives consensus and refusals from persisted node rows, enforces platform cluster read access, and derives tenant scope from the authenticated context; the BFF forwards credentials and inputs unchanged'

const WRITE_DELEGATED =
    'the fleet service owns schema compatibility reports, consensus recomputation and migration gates, enforces the cluster operator role, and derives actor and tenant scope from the authenticated context; the BFF forwards credentials and inputs unchanged'

/**
 * I06 F3 BFF forwarding surface.
 *
 * Every handler has exactly one access middleware (`accessDelegated`), an
 * authenticated session, and mutations re-check the cluster operator role
 * ceiling before forwarding to the fleet service. Inputs are forwarded
 * unchanged; no actor/organization ids are accepted from the caller.
 */
@Controller()
export class SchemaCompatibilityController {
    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityReport)
    schemaCompatibilityReport() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityReport
        )
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityReport(input)
            })
    }

    @Implement(
        bffSchemaCompatibilityContract.schemaCompatibilityRecomputeConsensus
    )
    schemaCompatibilityRecomputeConsensus() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityRecomputeConsensus
        )
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityRecomputeConsensus(
                    input
                )
            })
    }

    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityCheckJoin)
    schemaCompatibilityCheckJoin() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityCheckJoin
        )
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityCheckJoin(input)
            })
    }

    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityCheckReadiness)
    schemaCompatibilityCheckReadiness() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityCheckReadiness
        )
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityCheckReadiness(input)
            })
    }

    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityCheckUpgrade)
    schemaCompatibilityCheckUpgrade() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityCheckUpgrade
        )
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityCheckUpgrade(input)
            })
    }

    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityMatrix)
    schemaCompatibilityMatrix() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityMatrix
        )
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityMatrix(
                    input.query ?? {}
                )
            })
    }

    @Implement(bffSchemaCompatibilityContract.schemaCompatibilityStatus)
    schemaCompatibilityStatus() {
        return procedure(
            bffSchemaCompatibilityContract.schemaCompatibilityStatus
        )
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const service = yield* SchemaCompatibilityService
                return yield* service.schemaCompatibilityStatus()
            })
    }
}
