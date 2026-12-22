import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    SAFE_FAULT_CONFLICT_CODE,
    SAFE_FAULT_CONFLICT_STATUS,
    SAFE_FAULT_REFUSED_CODE,
    SAFE_FAULT_REFUSED_STATUS,
    safeFaultConflictPayloadSchema,
    safeFaultDrillActionInputSchema,
    safeFaultDrillCatalogueEntrySchema,
    safeFaultDrillCreateInputSchema,
    safeFaultDrillGetQuerySchema,
    safeFaultDrillListQuerySchema,
    safeFaultDrillReportSchema,
    safeFaultDrillSchema,
    safeFaultRefusedPayloadSchema,
} from './schemas'

export * from './schemas'

export function safeFaultDrillsRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SAFE_FAULT_REFUSED_CODE)
        .message('The safe-fault game day drill was refused')
        .status(SAFE_FAULT_REFUSED_STATUS)
        .data(safeFaultRefusedPayloadSchema)
}

export function safeFaultDrillsConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SAFE_FAULT_CONFLICT_CODE)
        .message('The safe-fault game day drill conflicts with persisted state')
        .status(SAFE_FAULT_CONFLICT_STATUS)
        .data(safeFaultConflictPayloadSchema)
}

const safeFaultDrillErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    safeFaultDrillsRefusedError(e),
    safeFaultDrillsConflictError(e),
]

const drillOps = standard.zod(safeFaultDrillSchema, 'safeFaultDrill')
const drillListOps = standard.zod(
    safeFaultDrillSchema.array(),
    'safeFaultDrillList'
)
const catalogueOps = standard.zod(
    safeFaultDrillCatalogueEntrySchema.array(),
    'safeFaultDrillCatalogue'
)
const reportOps = standard.zod(
    safeFaultDrillReportSchema,
    'safeFaultDrillReport'
)

export const safeFaultDrillsCatalogueContract = catalogueOps
    .list()
    .path('/catalogue')
    .input(z.object({}))
    .output(safeFaultDrillCatalogueEntrySchema.array())
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsCreateContract = drillOps
    .create()
    .path('/drills')
    .input((b) => b.body(safeFaultDrillCreateInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsStartContract = drillOps
    .create()
    .path('/drills/start')
    .input((b) => b.body(safeFaultDrillActionInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsAbortContract = drillOps
    .create()
    .path('/drills/abort')
    .input((b) => b.body(safeFaultDrillActionInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsGetContract = drillOps
    .list()
    .path('/drills/get')
    .input((b) => b.query(safeFaultDrillGetQuerySchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsListContract = drillListOps
    .list()
    .path('/drills')
    .input((b) => b.query(safeFaultDrillListQuerySchema))
    .output(safeFaultDrillSchema.array())
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsReportContract = reportOps
    .list()
    .path('/drills/report')
    .input((b) => b.query(safeFaultDrillGetQuerySchema))
    .output(safeFaultDrillReportSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const safeFaultDrillsContract = oc
    .meta(
        openapi({
            tags: ['Safe-fault game day drills'],
            prefix: '/safe-fault-drills',
        })
    )
    .router({
        catalogue: safeFaultDrillsCatalogueContract,
        create: safeFaultDrillsCreateContract,
        start: safeFaultDrillsStartContract,
        abort: safeFaultDrillsAbortContract,
        get: safeFaultDrillsGetContract,
        list: safeFaultDrillsListContract,
        report: safeFaultDrillsReportContract,
    })

export type SafeFaultDrillsContract = typeof safeFaultDrillsContract
