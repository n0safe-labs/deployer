import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    composeRuntimeUnavailableError,
    composeStackGitSyncUnsupportedError,
    composeStackIdempotencyConflictError,
    composeStackOwnershipConflictError,
    composeStackPartialFailureError,
} from './errors'
import {
    composeStackActionBodySchema,
    composeStackAdoptBodySchema,
    composeStackCreateBodySchema,
    composeStackGitSyncBodySchema,
    composeStackIdempotencyHeadersSchema,
    composeStackListQuerySchema,
    composeStackListSchema,
    composeStackLogsQuerySchema,
    composeStackLogsSchema,
    composeStackMutationResultSchema,
    composeStackOperationListQuerySchema,
    composeStackOperationListSchema,
    composeStackParamsSchema,
    composeStackSchema,
    composeStackStatusResultSchema,
    composeStackUpdateBodySchema,
} from './schemas'

const stackOps = standard.zod(composeStackSchema, 'composeStack')
const listOps = standard.zod(composeStackListSchema, 'composeStackList')
const mutationOps = standard.zod(
    composeStackMutationResultSchema,
    'composeStackMutation'
)
const statusOps = standard.zod(
    composeStackStatusResultSchema,
    'composeStackStatus'
)
const logsOps = standard.zod(composeStackLogsSchema, 'composeStackLogs')
const operationListOps = standard.zod(
    composeStackOperationListSchema,
    'composeStackOperationList'
)

export const composeStackListContract = listOps
    .list()
    .path('/')
    .input((b) => b.query(composeStackListQuerySchema))
    .output(composeStackListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const composeStackGetContract = stackOps
    .read()
    .path('/{stackId}')
    .input((b) => b.params(composeStackParamsSchema))
    .output(composeStackSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const composeStackCreateContract = mutationOps
    .create()
    .path('/')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .body(composeStackCreateBodySchema)
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
        composeStackOwnershipConflictError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackAdoptContract = mutationOps
    .create()
    .path('/adopt')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .body(composeStackAdoptBodySchema)
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
        composeStackOwnershipConflictError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackUpdateContract = mutationOps
    .create()
    .method('PATCH')
    .path('/{stackId}')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .params(composeStackParamsSchema)
            .body(composeStackUpdateBodySchema)
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackUpContract = mutationOps
    .create()
    .path('/{stackId}/up')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .params(composeStackParamsSchema)
            .body(composeStackActionBodySchema.default({}))
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
        composeStackPartialFailureError(e),
        composeStackOwnershipConflictError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackDownContract = mutationOps
    .create()
    .path('/{stackId}/down')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .params(composeStackParamsSchema)
            .body(composeStackActionBodySchema.default({}))
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
        composeStackOwnershipConflictError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackRedeployContract = mutationOps
    .create()
    .path('/{stackId}/redeploy')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .params(composeStackParamsSchema)
            .body(composeStackActionBodySchema.default({}))
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
        composeStackPartialFailureError(e),
        composeStackOwnershipConflictError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

export const composeStackStatusContract = statusOps
    .read()
    .path('/{stackId}/status')
    .input((b) => b.params(composeStackParamsSchema))
    .output(composeStackStatusResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
    ])
    .build()

export const composeStackLogsContract = logsOps
    .read()
    .path('/{stackId}/logs')
    .input((b) =>
        b.params(composeStackParamsSchema).query(composeStackLogsQuerySchema)
    )
    .output(composeStackLogsSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
    ])
    .build()

export const composeStackOperationsContract = operationListOps
    .list()
    .path('/{stackId}/operations')
    .input((b) =>
        b
            .params(composeStackParamsSchema)
            .query(composeStackOperationListQuerySchema)
    )
    .output(composeStackOperationListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const composeStackGitSyncContract = mutationOps
    .create()
    .path('/{stackId}/git-sync')
    .input((b) =>
        b
            .headers(composeStackIdempotencyHeadersSchema)
            .params(composeStackParamsSchema)
            .body(composeStackGitSyncBodySchema.default({}))
    )
    .output(composeStackMutationResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeStackGitSyncUnsupportedError(e),
        composeStackIdempotencyConflictError(e),
    ])
    .build()

/** The runtime's persisted compose stack lifecycle surface. */
export const composeStacksContract = oc
    .meta(openapi({ tags: ['Compose Stacks'], prefix: '/stacks' }))
    .router({
        list: composeStackListContract,
        get: composeStackGetContract,
        create: composeStackCreateContract,
        adopt: composeStackAdoptContract,
        update: composeStackUpdateContract,
        up: composeStackUpContract,
        down: composeStackDownContract,
        redeploy: composeStackRedeployContract,
        status: composeStackStatusContract,
        logs: composeStackLogsContract,
        operations: composeStackOperationsContract,
        gitSync: composeStackGitSyncContract,
    })

export type ComposeStacksContract = typeof composeStacksContract
export { composeStackListContract as composeStacksListContract }
export { composeStackGetContract as composeStacksGetContract }
export { composeStackCreateContract as composeStacksCreateContract }
export { composeStackAdoptContract as composeStacksAdoptContract }
export { composeStackUpdateContract as composeStacksUpdateContract }
export { composeStackUpContract as composeStacksUpContract }
export { composeStackDownContract as composeStacksDownContract }
export { composeStackRedeployContract as composeStacksRedeployContract }
export { composeStackStatusContract as composeStacksStatusContract }
export { composeStackLogsContract as composeStacksLogsContract }
export { composeStackOperationsContract as composeStacksOperationsContract }
export { composeStackGitSyncContract as composeStacksGitSyncContract }
