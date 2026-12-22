import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    composeRuntimeUnavailableError,
    composeStackGitSyncUnsupportedError,
    composeStackIdempotencyConflictError,
    composeStackOwnershipConflictError,
    composeStackPartialFailureError,
} from '@deployer/runtime-contracts/modules/docker/stacks/errors'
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
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

export {
    composeRuntimeUnavailablePayloadSchema as bffStacksRuntimeUnavailablePayloadSchema,
    composeStackGitSyncUnsupportedPayloadSchema as bffStacksGitSyncUnsupportedPayloadSchema,
    composeStackIdempotencyConflictPayloadSchema as bffStacksIdempotencyConflictPayloadSchema,
    composeStackOwnershipConflictPayloadSchema as bffStacksOwnershipConflictPayloadSchema,
    composeStackPartialFailurePayloadSchema as bffStacksPartialFailurePayloadSchema,
} from '@deployer/runtime-contracts/modules/docker/stacks/errors'
export {
    composeStackActionBodySchema as bffStacksActionBodySchema,
    composeStackAdoptBodySchema as bffStacksAdoptBodySchema,
    composeStackCreateBodySchema as bffStacksCreateBodySchema,
    composeStackGitSyncBodySchema as bffStacksGitSyncBodySchema,
    composeStackIdempotencyHeadersSchema as bffStacksIdempotencyHeadersSchema,
    composeStackListQuerySchema as bffStacksListQuerySchema,
    composeStackListSchema as bffStacksListSchema,
    composeStackLogsQuerySchema as bffStacksLogsQuerySchema,
    composeStackLogsSchema as bffStacksLogsSchema,
    composeStackMutationResultSchema as bffStacksMutationResultSchema,
    composeStackOperationListQuerySchema as bffStacksOperationListQuerySchema,
    composeStackOperationListSchema as bffStacksOperationListSchema,
    composeStackParamsSchema as bffStacksParamsSchema,
    composeStackSchema as bffStacksSchema,
    composeStackStatusResultSchema as bffStacksStatusResultSchema,
    composeStackSummarySchema as bffStacksSummarySchema,
    composeStackUpdateBodySchema as bffStacksUpdateBodySchema,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'
export type {
    ComposeStack as BffStacksStack,
    ComposeStackActionBody as BffStacksActionBody,
    ComposeStackAdoptBody as BffStacksAdoptBody,
    ComposeStackCreateBody as BffStacksCreateBody,
    ComposeStackGitSyncBody as BffStacksGitSyncBody,
    ComposeStackList as BffStacksList,
    ComposeStackListQuery as BffStacksListQuery,
    ComposeStackLogLine as BffStacksLogLine,
    ComposeStackLogs as BffStacksLogs,
    ComposeStackLogsQuery as BffStacksLogsQuery,
    ComposeStackMutationResult as BffStacksMutationResult,
    ComposeStackOperationList as BffStacksOperationList,
    ComposeStackOperation as BffStacksOperation,
    ComposeStackOperationAction as BffStacksOperationAction,
    ComposeStackOperationStatus as BffStacksOperationStatus,
    ComposeStackParams as BffStacksParams,
    ComposeStackServiceResult as BffStacksServiceResult,
    ComposeStackStatus as BffStacksStatus,
    ComposeStackStatusResult as BffStacksStatusResult,
    ComposeStackSummary as BffStacksSummary,
    ComposeStackUpdateBody as BffStacksUpdateBody,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

const stackOps = standard.zod(composeStackSchema, 'bffComposeStack')
const listOps = standard.zod(composeStackListSchema, 'bffComposeStackList')
const mutationOps = standard.zod(
    composeStackMutationResultSchema,
    'bffComposeStackMutation'
)
const statusOps = standard.zod(
    composeStackStatusResultSchema,
    'bffComposeStackStatus'
)
const logsOps = standard.zod(composeStackLogsSchema, 'bffComposeStackLogs')
const operationListOps = standard.zod(
    composeStackOperationListSchema,
    'bffComposeStackOperationList'
)

export const bffStacksListContract = listOps
    .list()
    .path('/')
    .input((b) => b.query(composeStackListQuerySchema))
    .output(composeStackListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffStacksGetContract = stackOps
    .read()
    .path('/{stackId}')
    .input((b) => b.params(composeStackParamsSchema))
    .output(composeStackSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffStacksCreateContract = mutationOps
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

export const bffStacksAdoptContract = mutationOps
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

export const bffStacksUpdateContract = mutationOps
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

export const bffStacksUpContract = mutationOps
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

export const bffStacksDownContract = mutationOps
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

export const bffStacksRedeployContract = mutationOps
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

export const bffStacksStatusContract = statusOps
    .read()
    .path('/{stackId}/status')
    .input((b) => b.params(composeStackParamsSchema))
    .output(composeStackStatusResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        composeRuntimeUnavailableError(e),
    ])
    .build()

export const bffStacksLogsContract = logsOps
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

export const bffStacksOperationsContract = operationListOps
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

export const bffStacksGitSyncContract = mutationOps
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

/**
 * Compose stacks — the BFF's public `/stacks` surface.
 *
 * Shapes are the runtime's own (no re-declaration drift); only the tags/prefix
 * live here. The BFF forwards the caller's credentials and the exact input plus
 * any Idempotency-Key header. It decides no lifecycle rule itself.
 */
export const bffStacksContract = oc
    .meta(openapi({ tags: ['Compose Stacks'], prefix: '/stacks' }))
    .router({
        list: bffStacksListContract,
        get: bffStacksGetContract,
        create: bffStacksCreateContract,
        adopt: bffStacksAdoptContract,
        update: bffStacksUpdateContract,
        up: bffStacksUpContract,
        down: bffStacksDownContract,
        redeploy: bffStacksRedeployContract,
        status: bffStacksStatusContract,
        logs: bffStacksLogsContract,
        operations: bffStacksOperationsContract,
        gitSync: bffStacksGitSyncContract,
    })

export type BffStacksContract = typeof bffStacksContract
