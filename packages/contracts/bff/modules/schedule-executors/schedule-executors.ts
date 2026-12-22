import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'
import {
    scheduleExecutorDependencyMissingError,
    scheduleExecutorIdempotencyConflictError,
    scheduleExecutorRefusedError,
    scheduleExecutorUpstreamFailedError,
} from '@deployer/runtime-contracts/modules/schedule-executors/errors'
import {
    scheduleExecutorActionBodySchema,
    scheduleExecutorConfigureBodySchema,
    scheduleExecutorDeleteQuerySchema,
    scheduleExecutorMutationResultSchema,
    scheduleExecutorOperationListSchema,
    scheduleExecutorOperationsQuerySchema,
    scheduleExecutorStateSchema,
    scheduleExecutorStatusQuerySchema,
    scheduleExecutorUpdateBodySchema,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'
import type {
    ScheduleExecutorMapping,
    ScheduleExecutorMutationResult,
    ScheduleExecutorOperation,
    ScheduleExecutorOperationList,
    ScheduleExecutorState,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'

export type BffScheduleExecutorMapping = ScheduleExecutorMapping
export type BffScheduleExecutorOperation = ScheduleExecutorOperation
export type BffScheduleExecutorState = ScheduleExecutorState
export type BffScheduleExecutorMutationResult = ScheduleExecutorMutationResult
export type { ScheduleExecutorMutationResult }
export type BffScheduleExecutorOperationList = ScheduleExecutorOperationList

export const bffScheduleExecutorParamsSchema = z.object({
    serviceId: z.uuid(),
    scheduleId: z.uuid(),
})

const stateOps = standard.zod(
    scheduleExecutorStateSchema,
    'bffScheduleExecutorState'
)
const mutationOps = standard.zod(
    scheduleExecutorMutationResultSchema,
    'bffScheduleExecutorMutation'
)
const operationListOps = standard.zod(
    scheduleExecutorOperationListSchema,
    'bffScheduleExecutorOperationList'
)

const executorErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    scheduleExecutorRefusedError(e),
    scheduleExecutorDependencyMissingError(e),
    scheduleExecutorUpstreamFailedError(e),
    scheduleExecutorIdempotencyConflictError(e),
]

const base = '/services/{serviceId}/schedules/{scheduleId}/executor'

export const bffScheduleExecutorStatusContract = stateOps
    .read()
    .path(base)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .query(scheduleExecutorStatusQuerySchema)
    )
    .output(scheduleExecutorStateSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorOperationsContract = operationListOps
    .list()
    .path(`${base}/operations`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .query(scheduleExecutorOperationsQuerySchema)
    )
    .output(scheduleExecutorOperationListSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorConfigureContract = mutationOps
    .create()
    .path(`${base}/configure`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorConfigureBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorUpdateContract = mutationOps
    .patch()
    .path(`${base}/mapping`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorUpdateBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorSuspendContract = mutationOps
    .create()
    .path(`${base}/suspend`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorResumeContract = mutationOps
    .create()
    .path(`${base}/resume`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorTriggerContract = mutationOps
    .create()
    .path(`${base}/trigger`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorSyncContract = mutationOps
    .create()
    .path(`${base}/sync`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorDeleteContract = mutationOps
    .delete()
    .path(`${base}/mapping`)
    .input((b) =>
        b
            .params(bffScheduleExecutorParamsSchema)
            .query(scheduleExecutorDeleteQuerySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const bffScheduleExecutorsContract = oc
    .meta(openapi({ tags: ['Schedule executors'] }))
    .router({
        status: bffScheduleExecutorStatusContract,
        operations: bffScheduleExecutorOperationsContract,
        configure: bffScheduleExecutorConfigureContract,
        update: bffScheduleExecutorUpdateContract,
        suspend: bffScheduleExecutorSuspendContract,
        resume: bffScheduleExecutorResumeContract,
        trigger: bffScheduleExecutorTriggerContract,
        sync: bffScheduleExecutorSyncContract,
        delete: bffScheduleExecutorDeleteContract,
    })

export type BffScheduleExecutorsContract = typeof bffScheduleExecutorsContract
