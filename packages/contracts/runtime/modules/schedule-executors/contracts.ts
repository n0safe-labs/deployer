import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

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
} from './errors'
import {
    scheduleExecutorActionBodySchema,
    scheduleExecutorConfigureBodySchema,
    scheduleExecutorDeleteQuerySchema,
    scheduleExecutorMutationResultSchema,
    scheduleExecutorOperationListSchema,
    scheduleExecutorOperationsQuerySchema,
    scheduleExecutorParamsSchema,
    scheduleExecutorStateSchema,
    scheduleExecutorStatusQuerySchema,
    scheduleExecutorUpdateBodySchema,
} from './schemas'

const stateOps = standard.zod(
    scheduleExecutorStateSchema,
    'scheduleExecutorState'
)
const mutationOps = standard.zod(
    scheduleExecutorMutationResultSchema,
    'scheduleExecutorMutation'
)
const operationListOps = standard.zod(
    scheduleExecutorOperationListSchema,
    'scheduleExecutorOperationList'
)

const executorErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    scheduleExecutorRefusedError(e),
    scheduleExecutorDependencyMissingError(e),
    scheduleExecutorUpstreamFailedError(e),
    scheduleExecutorIdempotencyConflictError(e),
]

export const scheduleExecutorStatusContract = stateOps
    .read()
    .path('/schedule-executors/{scheduleId}')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .query(scheduleExecutorStatusQuerySchema)
    )
    .output(scheduleExecutorStateSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorOperationsContract = operationListOps
    .list()
    .path('/schedule-executors/{scheduleId}/operations')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .query(scheduleExecutorOperationsQuerySchema)
    )
    .output(scheduleExecutorOperationListSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorConfigureContract = mutationOps
    .create()
    .path('/schedule-executors/{scheduleId}/configure')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorConfigureBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorUpdateContract = mutationOps
    .patch()
    .path('/schedule-executors/{scheduleId}/mapping')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorUpdateBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorSuspendContract = mutationOps
    .create()
    .path('/schedule-executors/{scheduleId}/suspend')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorResumeContract = mutationOps
    .create()
    .path('/schedule-executors/{scheduleId}/resume')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorTriggerContract = mutationOps
    .create()
    .path('/schedule-executors/{scheduleId}/trigger')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorSyncContract = mutationOps
    .create()
    .path('/schedule-executors/{scheduleId}/sync')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .body(scheduleExecutorActionBodySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorDeleteContract = mutationOps
    .delete()
    .path('/schedule-executors/{scheduleId}/mapping')
    .input((b) =>
        b
            .params(scheduleExecutorParamsSchema)
            .query(scheduleExecutorDeleteQuerySchema)
    )
    .output(scheduleExecutorMutationResultSchema)
    .tags('Schedule executors')
    .errors(executorErrors)
    .build()

export const scheduleExecutorsContract = oc
    .meta(openapi({ tags: ['Schedule executors'] }))
    .router({
        status: scheduleExecutorStatusContract,
        operations: scheduleExecutorOperationsContract,
        configure: scheduleExecutorConfigureContract,
        update: scheduleExecutorUpdateContract,
        suspend: scheduleExecutorSuspendContract,
        resume: scheduleExecutorResumeContract,
        trigger: scheduleExecutorTriggerContract,
        sync: scheduleExecutorSyncContract,
        delete: scheduleExecutorDeleteContract,
    })

export type ScheduleExecutorsContract = typeof scheduleExecutorsContract
