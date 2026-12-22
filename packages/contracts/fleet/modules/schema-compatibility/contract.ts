import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    SCHEMA_COMPATIBILITY_REFUSED_CODE,
    SCHEMA_COMPATIBILITY_REFUSED_STATUS,
    schemaCompatibilityConsensusInputSchema,
    schemaCompatibilityConsensusStateSchema,
    schemaCompatibilityJoinInputSchema,
    schemaCompatibilityMatrixQuerySchema,
    schemaCompatibilityMatrixResultSchema,
    schemaCompatibilityNodeVersionSchema,
    schemaCompatibilityReadinessInputSchema,
    schemaCompatibilityReadinessResultSchema,
    schemaCompatibilityRefusedPayloadSchema,
    schemaCompatibilityReportInputSchema,
    schemaCompatibilityStatusResultSchema,
    schemaCompatibilityUpgradeInputSchema,
    schemaCompatibilityVerdictSchema,
} from './schemas'

export * from './schemas'

export function schemaCompatibilityRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SCHEMA_COMPATIBILITY_REFUSED_CODE)
        .message('The schema compatibility gate refused the operation')
        .status(SCHEMA_COMPATIBILITY_REFUSED_STATUS)
        .data(schemaCompatibilityRefusedPayloadSchema)
}

const schemaCompatibilityErrors = (
    e: (code?: string) => ErrorDefinitionBuilder
) => [...standardDomainErrorContracts(e), schemaCompatibilityRefusedError(e)]

const nodeVersionOps = standard.zod(
    schemaCompatibilityNodeVersionSchema,
    'schemaCompatibilityNodeVersion'
)
const consensusOps = standard.zod(
    schemaCompatibilityConsensusStateSchema,
    'schemaCompatibilityConsensusState'
)
const verdictOps = standard.zod(
    schemaCompatibilityVerdictSchema,
    'schemaCompatibilityVerdict'
)
const readinessOps = standard.zod(
    schemaCompatibilityReadinessResultSchema,
    'schemaCompatibilityReadiness'
)
const matrixOps = standard.zod(
    schemaCompatibilityMatrixResultSchema,
    'schemaCompatibilityMatrix'
)
const statusOps = standard.zod(
    schemaCompatibilityStatusResultSchema,
    'schemaCompatibilityStatus'
)

export const schemaCompatibilityReportContract = nodeVersionOps
    .create()
    .path('/report')
    .input((b) => b.body(schemaCompatibilityReportInputSchema))
    .output(schemaCompatibilityNodeVersionSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityRecomputeConsensusContract = consensusOps
    .create()
    .path('/consensus/recompute')
    .input((b) => b.body(schemaCompatibilityConsensusInputSchema))
    .output(schemaCompatibilityConsensusStateSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityCheckJoinContract = verdictOps
    .create()
    .path('/check-join')
    .input((b) => b.body(schemaCompatibilityJoinInputSchema))
    .output(schemaCompatibilityVerdictSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityCheckReadinessContract = readinessOps
    .create()
    .path('/check-readiness')
    .input((b) => b.body(schemaCompatibilityReadinessInputSchema))
    .output(schemaCompatibilityReadinessResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityCheckUpgradeContract = verdictOps
    .create()
    .path('/check-upgrade')
    .input((b) => b.body(schemaCompatibilityUpgradeInputSchema))
    .output(schemaCompatibilityVerdictSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityMatrixContract = matrixOps
    .list()
    .path('/matrix')
    .input((b) => b.query(schemaCompatibilityMatrixQuerySchema))
    .output(schemaCompatibilityMatrixResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityStatusContract = statusOps
    .list()
    .path('/status')
    .output(schemaCompatibilityStatusResultSchema)
    .errors(schemaCompatibilityErrors)
    .build()

export const schemaCompatibilityContract = oc
    .meta(
        openapi({
            tags: ['Schema compatibility'],
            prefix: '/schema-compatibility',
        })
    )
    .router({
        schemaCompatibilityReport: schemaCompatibilityReportContract,
        schemaCompatibilityRecomputeConsensus:
            schemaCompatibilityRecomputeConsensusContract,
        schemaCompatibilityCheckJoin: schemaCompatibilityCheckJoinContract,
        schemaCompatibilityCheckReadiness:
            schemaCompatibilityCheckReadinessContract,
        schemaCompatibilityCheckUpgrade:
            schemaCompatibilityCheckUpgradeContract,
        schemaCompatibilityMatrix: schemaCompatibilityMatrixContract,
        schemaCompatibilityStatus: schemaCompatibilityStatusContract,
    })

export type SchemaCompatibilityContract = typeof schemaCompatibilityContract
