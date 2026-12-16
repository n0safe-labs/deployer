import { Context, Effect } from 'effect'

import {
    runtimeSecretReadInputSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretsListQuerySchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeSecretRead,
    type RuntimeSecretRotate,
    type RuntimeSecretsList,
} from './runtime-domain-gateway.service'

export class RuntimeSecretsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeSecretsInvalidArgumentError'
    }
}

export type RuntimeSecretsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeSecretsList,
        RuntimeSecretsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly read: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretRead,
        RuntimeSecretsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly rotate: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretRotate,
        RuntimeSecretsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeSecretsServiceImpl implements RuntimeSecretsServiceShape {
    list(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeSecretsServiceShape['list']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretsListQuerySchema.safeParse(query ?? {})
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretsInvalidArgumentError(
                        'invalid_query',
                        'Secrets list query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getSecrets(call, parsed.data)
        })
    }

    read(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSecretsServiceShape['read']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretReadInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretsInvalidArgumentError(
                        'invalid_read_input',
                        'Secret read request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.readSecret(call, parsed.data)
        })
    }

    rotate(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSecretsServiceShape['rotate']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretRotateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretsInvalidArgumentError(
                        'invalid_rotate_input',
                        'Secret rotation request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.rotateSecret(call, parsed.data)
        })
    }
}

export class RuntimeSecretsService extends Context.Service<
    RuntimeSecretsService,
    RuntimeSecretsServiceShape
>()('node-agent/RuntimeSecretsService') {
    static readonly live = RuntimeSecretsServiceImpl
}
