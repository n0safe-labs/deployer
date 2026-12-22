import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    safeFaultDrillsConflictError,
    safeFaultDrillsRefusedError,
} from '@deployer/fleet-contracts/modules/game-day-drills/contract'
import {
    safeFaultDrillActionInputSchema,
    safeFaultDrillCatalogueEntrySchema,
    safeFaultDrillCreateInputSchema,
    safeFaultDrillGetQuerySchema,
    safeFaultDrillListQuerySchema,
    safeFaultDrillReportSchema,
    safeFaultDrillSchema,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export * from './schemas'
export {
    safeFaultDrillsConflictError,
    safeFaultDrillsRefusedError,
} from '@deployer/fleet-contracts/modules/game-day-drills/contract'

const safeFaultDrillErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    safeFaultDrillsRefusedError(e),
    safeFaultDrillsConflictError(e),
]

const drillOps = standard.zod(safeFaultDrillSchema, 'bffSafeFaultDrill')
const drillListOps = standard.zod(
    safeFaultDrillSchema.array(),
    'bffSafeFaultDrillList'
)
const catalogueOps = standard.zod(
    safeFaultDrillCatalogueEntrySchema.array(),
    'bffSafeFaultDrillCatalogue'
)
const reportOps = standard.zod(
    safeFaultDrillReportSchema,
    'bffSafeFaultDrillReport'
)

export const bffSafeFaultDrillsCatalogueContract = catalogueOps
    .list()
    .path('/fleet/safe-fault-drills/catalogue')
    .input(z.object({}))
    .output(safeFaultDrillCatalogueEntrySchema.array())
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsCreateContract = drillOps
    .create()
    .path('/fleet/safe-fault-drills/drills')
    .input((b) => b.body(safeFaultDrillCreateInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsStartContract = drillOps
    .create()
    .path('/fleet/safe-fault-drills/drills/start')
    .input((b) => b.body(safeFaultDrillActionInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsAbortContract = drillOps
    .create()
    .path('/fleet/safe-fault-drills/drills/abort')
    .input((b) => b.body(safeFaultDrillActionInputSchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsGetContract = drillOps
    .list()
    .path('/fleet/safe-fault-drills/drills/get')
    .input((b) => b.query(safeFaultDrillGetQuerySchema))
    .output(safeFaultDrillSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsListContract = drillListOps
    .list()
    .path('/fleet/safe-fault-drills/drills')
    .input((b) => b.query(safeFaultDrillListQuerySchema))
    .output(safeFaultDrillSchema.array())
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsReportContract = reportOps
    .list()
    .path('/fleet/safe-fault-drills/drills/report')
    .input((b) => b.query(safeFaultDrillGetQuerySchema))
    .output(safeFaultDrillReportSchema)
    .errors(safeFaultDrillErrors)
    .build()

export const bffSafeFaultDrillsContract = oc
    .meta(openapi({ tags: ['Safe-fault game day drills'] }))
    .router({
        catalogue: bffSafeFaultDrillsCatalogueContract,
        create: bffSafeFaultDrillsCreateContract,
        start: bffSafeFaultDrillsStartContract,
        abort: bffSafeFaultDrillsAbortContract,
        get: bffSafeFaultDrillsGetContract,
        list: bffSafeFaultDrillsListContract,
        report: bffSafeFaultDrillsReportContract,
    })

export type BffSafeFaultDrillsContract = typeof bffSafeFaultDrillsContract
