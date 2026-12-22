import { Context, Effect } from 'effect'

import { composeStacksContract } from '@deployer/runtime-contracts/modules/docker/stacks/contracts'
import type {
    ComposeStackActionBody,
    ComposeStackAdoptBody,
    ComposeStackCreateBody,
    ComposeStackGitSyncBody,
    ComposeStackIdempotencyHeaders,
    ComposeStackList,
    ComposeStackListQuery,
    ComposeStack,
    ComposeStackLogs,
    ComposeStackLogsQuery,
    ComposeStackMutationResult,
    ComposeStackOperationList,
    ComposeStackOperationListQuery,
    ComposeStackParams,
    ComposeStackStatusResult,
    ComposeStackUpdateBody,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import { StacksClientsPort } from '../stacks.clients.port'

export type StacksListInput = { readonly query: ComposeStackListQuery }
export type StacksGetInput = { readonly params: ComposeStackParams }
export type StacksCreateInput = {
    readonly headers?: ComposeStackIdempotencyHeaders | undefined
    readonly body: ComposeStackCreateBody
}
export type StacksAdoptInput = {
    readonly headers?: ComposeStackIdempotencyHeaders | undefined
    readonly body: ComposeStackAdoptBody
}
export type StacksUpdateInput = {
    readonly headers?: ComposeStackIdempotencyHeaders | undefined
    readonly params: ComposeStackParams
    readonly body: ComposeStackUpdateBody
}
export type StacksActionInput = {
    readonly headers?: ComposeStackIdempotencyHeaders | undefined
    readonly params: ComposeStackParams
    readonly body: ComposeStackActionBody
}
export type StacksStatusInput = { readonly params: ComposeStackParams }
export type StacksLogsInput = {
    readonly params: ComposeStackParams
    readonly query: ComposeStackLogsQuery
}
export type StacksOperationsInput = {
    readonly params: ComposeStackParams
    readonly query: ComposeStackOperationListQuery
}
export type StacksGitSyncInput = {
    readonly headers?: ComposeStackIdempotencyHeaders | undefined
    readonly params: ComposeStackParams
    readonly body: ComposeStackGitSyncBody
}

export type StacksServiceShape = {
    readonly list: (
        input: StacksListInput
    ) => Effect.Effect<ComposeStackList, unknown, StacksClientsPort>
    readonly get: (
        input: StacksGetInput
    ) => Effect.Effect<ComposeStack, unknown, StacksClientsPort>
    readonly create: (
        input: StacksCreateInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly adopt: (
        input: StacksAdoptInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly update: (
        input: StacksUpdateInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly up: (
        input: StacksActionInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly down: (
        input: StacksActionInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly redeploy: (
        input: StacksActionInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
    readonly status: (
        input: StacksStatusInput
    ) => Effect.Effect<ComposeStackStatusResult, unknown, StacksClientsPort>
    readonly logs: (
        input: StacksLogsInput
    ) => Effect.Effect<ComposeStackLogs, unknown, StacksClientsPort>
    readonly operations: (
        input: StacksOperationsInput
    ) => Effect.Effect<ComposeStackOperationList, unknown, StacksClientsPort>
    readonly gitSync: (
        input: StacksGitSyncInput
    ) => Effect.Effect<ComposeStackMutationResult, unknown, StacksClientsPort>
}

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* StacksClientsPort
        return clients.effectFor('runtime', composeStacksContract)
    })
}

/**
 * Forwarding surface for the persisted compose stack lifecycle. The runtime owns
 * tenant/project access, lifecycle rules, idempotency and the operation ledger;
 * the BFF forwards the exact input (including any idempotency header) and lets
 * typed runtime errors propagate unchanged.
 */
class StacksServiceImpl implements StacksServiceShape {
    list(input: StacksListInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.list(input)
        })
    }

    get(input: StacksGetInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.get(input)
        })
    }

    create(input: StacksCreateInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.create(input)
        })
    }

    adopt(input: StacksAdoptInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.adopt(input)
        })
    }

    update(input: StacksUpdateInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.update(input)
        })
    }

    up(input: StacksActionInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.up(input)
        })
    }

    down(input: StacksActionInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.down(input)
        })
    }

    redeploy(input: StacksActionInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.redeploy(input)
        })
    }

    status(input: StacksStatusInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.status(input)
        })
    }

    logs(input: StacksLogsInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.logs(input)
        })
    }

    operations(input: StacksOperationsInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.operations(input)
        })
    }

    gitSync(input: StacksGitSyncInput) {
        return Effect.gen(function* () {
            const clients = yield* runtime()
            return yield* clients.gitSync(input)
        })
    }
}

export class StacksService extends Context.Service<
    StacksService,
    StacksServiceShape
>()('bff/StacksService') {
    static readonly live = StacksServiceImpl
}
