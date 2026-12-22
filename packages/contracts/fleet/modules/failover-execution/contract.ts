import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    FAILOVER_CONFLICT_CODE,
    FAILOVER_CONFLICT_STATUS,
    FAILOVER_REFUSED_CODE,
    FAILOVER_REFUSED_STATUS,
    createFailoverDrillInputSchema,
    createFailoverExecutionInputSchema,
    failoverConflictPayloadSchema,
    failoverDrillGetQuerySchema,
    failoverDrillListQuerySchema,
    failoverDrillSchema,
    failoverExecutionActionInputSchema,
    failoverExecutionGetQuerySchema,
    failoverExecutionListQuerySchema,
    failoverExecutionSchema,
    failoverRefusedPayloadSchema,
    runFailoverDrillInputSchema,
} from './schemas'

export * from './schemas'

export function failoverRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(FAILOVER_REFUSED_CODE)
        .message('The failover preflight refused to execute')
        .status(FAILOVER_REFUSED_STATUS)
        .data(failoverRefusedPayloadSchema)
}

export function failoverConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(FAILOVER_CONFLICT_CODE)
        .message('The failover operation conflicts with persisted state')
        .status(FAILOVER_CONFLICT_STATUS)
        .data(failoverConflictPayloadSchema)
}

const failoverErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    failoverRefusedError(e),
    failoverConflictError(e),
]

const executionOps = standard.zod(failoverExecutionSchema, 'failoverExecution')
const executionListOps = standard.zod(
    failoverExecutionSchema.array(),
    'failoverExecutionList'
)
const drillOps = standard.zod(failoverDrillSchema, 'failoverDrill')
const drillListOps = standard.zod(
    failoverDrillSchema.array(),
    'failoverDrillList'
)

export const failoverExecutionCreateContract = executionOps
    .create()
    .path('/executions')
    .input((b) => b.body(createFailoverExecutionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const failoverExecutionStartContract = executionOps
    .create()
    .path('/executions/start')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const failoverExecutionResumeContract = executionOps
    .create()
    .path('/executions/resume')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const failoverExecutionRollbackContract = executionOps
    .create()
    .path('/executions/rollback')
    .input((b) => b.body(failoverExecutionActionInputSchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const failoverExecutionListContract = executionListOps
    .list()
    .path('/executions')
    .input((b) => b.query(failoverExecutionListQuerySchema))
    .output(failoverExecutionSchema.array())
    .errors(failoverErrors)
    .build()

export const failoverExecutionGetContract = executionOps
    .list()
    .path('/executions/get')
    .input((b) => b.query(failoverExecutionGetQuerySchema))
    .output(failoverExecutionSchema)
    .errors(failoverErrors)
    .build()

export const failoverDrillCreateContract = drillOps
    .create()
    .path('/drills')
    .input((b) => b.body(createFailoverDrillInputSchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const failoverDrillRunContract = drillOps
    .create()
    .path('/drills/run')
    .input((b) => b.body(runFailoverDrillInputSchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const failoverDrillListContract = drillListOps
    .list()
    .path('/drills')
    .input((b) => b.query(failoverDrillListQuerySchema))
    .output(failoverDrillSchema.array())
    .errors(failoverErrors)
    .build()

export const failoverDrillGetContract = drillOps
    .list()
    .path('/drills/get')
    .input((b) => b.query(failoverDrillGetQuerySchema))
    .output(failoverDrillSchema)
    .errors(failoverErrors)
    .build()

export const failoverExecutionContract = oc
    .meta(openapi({ tags: ['Failover execution'], prefix: '/failover' }))
    .router({
        create: failoverExecutionCreateContract,
        start: failoverExecutionStartContract,
        resume: failoverExecutionResumeContract,
        rollback: failoverExecutionRollbackContract,
        list: failoverExecutionListContract,
        get: failoverExecutionGetContract,
        createDrill: failoverDrillCreateContract,
        runDrill: failoverDrillRunContract,
        listDrills: failoverDrillListContract,
        getDrill: failoverDrillGetContract,
    })

export type FailoverExecutionContract = typeof failoverExecutionContract
