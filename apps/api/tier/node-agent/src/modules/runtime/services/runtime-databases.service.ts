import { Context, Effect } from 'effect'

import {
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchDeleteParamsSchema,
    runtimeDatabaseConnectionHelperQuerySchema,
    runtimeDatabaseRotateInputSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDatabaseBranchesList,
    type RuntimeDatabaseBranch,
    type RuntimeDatabaseBranchDelete,
    type RuntimeDatabaseConnectionHelper,
    type RuntimeDatabaseRotate,
    type RuntimeDatabasesList,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimeDatabasesInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeDatabasesInvalidArgumentError'
    }
}

export type RuntimeDatabasesServiceShape = {
    readonly list: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeDatabasesList,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly connectionHelper: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeDatabaseConnectionHelper,
        RuntimeDatabasesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly rotateCredentials: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeDatabaseRotate,
        RuntimeDatabasesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly branchesList: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeDatabaseBranchesList,
        RuntimeDatabasesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly branchCreate: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeDatabaseBranch,
        RuntimeDatabasesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly branchDelete: (
        call: RuntimeDomainCall,
        branchId: unknown
    ) => Effect.Effect<
        RuntimeDatabaseBranchDelete,
        RuntimeDatabasesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeDatabasesServiceImpl implements RuntimeDatabasesServiceShape {
    list(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDatabasesServiceShape['list']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getDatabases(call)
        })
    }

    connectionHelper(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeDatabasesServiceShape['connectionHelper']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseConnectionHelperQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDatabasesInvalidArgumentError(
                        'invalid_query',
                        'Database connection helper query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getDatabaseConnectionHelper(call, parsed.data)
        })
    }

    rotateCredentials(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeDatabasesServiceShape['rotateCredentials']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseRotateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDatabasesInvalidArgumentError(
                        'invalid_rotate_input',
                        'Database credential rotation request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.rotateDatabaseCredentials(call, parsed.data)
        })
    }

    branchesList(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeDatabasesServiceShape['branchesList']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseBranchesListQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDatabasesInvalidArgumentError(
                        'invalid_query',
                        'Database branches query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.listDatabaseBranches(call, parsed.data)
        })
    }

    branchCreate(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeDatabasesServiceShape['branchCreate']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeDatabaseBranchCreateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDatabasesInvalidArgumentError(
                        'invalid_branch_input',
                        'Database branch request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.createDatabaseBranch(call, parsed.data)
        })
    }

    branchDelete(
        call: RuntimeDomainCall,
        branchId: unknown
    ): ReturnType<RuntimeDatabasesServiceShape['branchDelete']> {
        return Effect.gen(function* () {
            const parsed = runtimeDatabaseBranchDeleteParamsSchema.safeParse({
                branchId,
            })
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDatabasesInvalidArgumentError(
                        'invalid_branch_id',
                        'Database branch id is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.deleteDatabaseBranch(
                call,
                parsed.data.branchId
            )
        })
    }
}

export class RuntimeDatabasesService extends Context.Service<
    RuntimeDatabasesService,
    RuntimeDatabasesServiceShape
>()('node-agent/RuntimeDatabasesService') {
    static readonly live = RuntimeDatabasesServiceImpl
}
