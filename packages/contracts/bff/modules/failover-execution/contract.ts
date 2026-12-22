import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    failoverConflictError,
    failoverRefusedError,
} from '@deployer/fleet-contracts/modules/failover-execution/contract'
import {
    createFailoverDrillInputSchema,
    createFailoverExecutionInputSchema,
    failoverDrillGetQuerySchema,
    failoverDrillListQuerySchema,
    failoverDrillSchema,
    failoverExecutionActionInputSchema,
    failoverExecutionGetQuerySchema,
    failoverExecutionListQuerySchema,
    failoverExecutionSchema,
    runFailoverDrillInputSchema,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export * from './schemas'
export {
    failoverConflictError,
    failoverRefusedError,
} from '@deployer/fleet-contracts/modules/failover-execution/contract'

const failoverErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    failoverRefusedError(e),
    failoverConflictError(e),
]

const executionOps = standard.zod(
    failoverExecutionSchema,
    'bffFailoverExecution'
)
const executionListOps = standard.zod(
    failoverExecutionSchema.array(),
    'bffFailoverExecutionList'
)
const drillOps = standard.zod(failoverDrillSchema, 'bffFailoverDrill')
const drillListOps = standard.zod(
    failoverDrillSchema.array(),
    'bffFailoverDrillList'
)

export const bffFailoverExecutionCreateContract = executionOps
    .create()
    .path('/fleet/failover/executions')
    .input((b) => b.body(createFailoverExecutionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionStartContract = executionOps
    .create()
    .path('/fleet/failover/executions/start')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionResumeContract = executionOps
    .create()
    .path('/fleet/failover/executions/resume')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionRollbackContract = executionOps
    .create()
    .path('/fleet/failover/executions/rollback')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionListContract = executionListOps
    .list()
    .path('/fleet/failover/executions')
    .input((b) => b.query(failoverExecutionListQuerySchema))
    .output(failoverExecutionSchema.array())
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionGetContract = executionOps
    .list()
    .path('/fleet/failover/executions/get')
    .input((b) => b.query(failoverExecutionGetQuerySchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverDrillCreateContract = drillOps
    .create()
    .path('/fleet/failover/drills')
    .input((b) => b.body(createFailoverDrillInputSchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverDrillRunContract = drillOps
    .create()
    .path('/fleet/failover/drills/run')
    .input((b) => b.body(runFailoverDrillInputSchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverDrillListContract = drillListOps
    .list()
    .path('/fleet/failover/drills')
    .input((b) => b.query(failoverDrillListQuerySchema))
    .output(failoverDrillSchema.array())
    .errors(failoverErrors)
    .build()

export const bffFailoverDrillGetContract = drillOps
    .list()
    .path('/fleet/failover/drills/get')
    .input((b) => b.query(failoverDrillGetQuerySchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const bffFailoverExecutionContract = oc
    .meta(openapi({ tags: ['Failover execution'] }))
    .router({
        create: bffFailoverExecutionCreateContract,
        start: bffFailoverExecutionStartContract,
        resume: bffFailoverExecutionResumeContract,
        rollback: bffFailoverExecutionRollbackContract,
        list: bffFailoverExecutionListContract,
        get: bffFailoverExecutionGetContract,
        createDrill: bffFailoverDrillCreateContract,
        runDrill: bffFailoverDrillRunContract,
        listDrills: bffFailoverDrillListContract,
        getDrill: bffFailoverDrillGetContract,
    })

export type BffFailoverExecutionContract = typeof bffFailoverExecutionContract
