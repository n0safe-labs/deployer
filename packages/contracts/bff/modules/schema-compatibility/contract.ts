import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { schemaCompatibilityRefusedError } from '@deployer/fleet-contracts/modules/schema-compatibility/contract'
import {
    schemaCompatibilityConsensusInputSchema,
    schemaCompatibilityConsensusStateSchema,
    schemaCompatibilityJoinInputSchema,
    schemaCompatibilityMatrixQuerySchema,
    schemaCompatibilityMatrixResultSchema,
    schemaCompatibilityNodeVersionSchema,
    schemaCompatibilityReadinessInputSchema,
    schemaCompatibilityReadinessResultSchema,
    schemaCompatibilityReportInputSchema,
    schemaCompatibilityStatusResultSchema,
    schemaCompatibilityUpgradeInputSchema,
    schemaCompatibilityVerdictSchema,
} from '@deployer/fleet-contracts/modules/schema-compatibility/schemas'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export * from './schemas'
export { schemaCompatibilityRefusedError } from '@deployer/fleet-contracts/modules/schema-compatibility/contract'

const schemaCompatibilityErrors = (
    e: (code?: string) => ErrorDefinitionBuilder
) => [...standardDomainErrorContracts(e), schemaCompatibilityRefusedError(e)]

const nodeVersionOps = standard.zod(
    schemaCompatibilityNodeVersionSchema,
    'bffSchemaCompatibilityNodeVersion'
)
const consensusOps = standard.zod(
    schemaCompatibilityConsensusStateSchema,
    'bffSchemaCompatibilityConsensusState'
)
const verdictOps = standard.zod(
    schemaCompatibilityVerdictSchema,
    'bffSchemaCompatibilityVerdict'
)
const readinessOps = standard.zod(
    schemaCompatibilityReadinessResultSchema,
    'bffSchemaCompatibilityReadiness'
)
const matrixOps = standard.zod(
    schemaCompatibilityMatrixResultSchema,
    'bffSchemaCompatibilityMatrix'
)
const statusOps = standard.zod(
    schemaCompatibilityStatusResultSchema,
    'bffSchemaCompatibilityStatus'
)

export const bffSchemaCompatibilityReportContract = nodeVersionOps
    .create()
    .path('/fleet/schema-compatibility/report')
    .input((b) => b.body(schemaCompatibilityReportInputSchema))
    .output(schemaCompatibilityNodeVersionSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityRecomputeConsensusContract = consensusOps
    .create()
    .path('/fleet/schema-compatibility/consensus/recompute')
    .input((b) => b.body(schemaCompatibilityConsensusInputSchema))
    .output(schemaCompatibilityConsensusStateSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityCheckJoinContract = verdictOps
    .create()
    .path('/fleet/schema-compatibility/check-join')
    .input((b) => b.body(schemaCompatibilityJoinInputSchema))
    .output(schemaCompatibilityVerdictSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityCheckReadinessContract = readinessOps
    .create()
    .path('/fleet/schema-compatibility/check-readiness')
    .input((b) => b.body(schemaCompatibilityReadinessInputSchema))
    .output(schemaCompatibilityReadinessResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityCheckUpgradeContract = verdictOps
    .create()
    .path('/fleet/schema-compatibility/check-upgrade')
    .input((b) => b.body(schemaCompatibilityUpgradeInputSchema))
    .output(schemaCompatibilityVerdictSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityMatrixContract = matrixOps
    .list()
    .path('/fleet/schema-compatibility/matrix')
    .input((b) => b.query(schemaCompatibilityMatrixQuerySchema))
    .output(schemaCompatibilityMatrixResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityStatusContract = statusOps
    .list()
    .path('/fleet/schema-compatibility/status')
    .output(schemaCompatibilityStatusResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const bffSchemaCompatibilityContract = oc
    .meta(openapi({ tags: ['Schema compatibility'] }))
    .router({
        schemaCompatibilityReport: bffSchemaCompatibilityReportContract,
        schemaCompatibilityRecomputeConsensus:
            bffSchemaCompatibilityRecomputeConsensusContract,
        schemaCompatibilityCheckJoin: bffSchemaCompatibilityCheckJoinContract,
        schemaCompatibilityCheckReadiness:
            bffSchemaCompatibilityCheckReadinessContract,
        schemaCompatibilityCheckUpgrade:
            bffSchemaCompatibilityCheckUpgradeContract,
        schemaCompatibilityMatrix: bffSchemaCompatibilityMatrixContract,
        schemaCompatibilityStatus: bffSchemaCompatibilityStatusContract,
    })

export type BffSchemaCompatibilityContract =
    typeof bffSchemaCompatibilityContract
