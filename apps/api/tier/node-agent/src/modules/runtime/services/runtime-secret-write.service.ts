import { Context, Effect } from 'effect'

import {
    runtimeSecretBindInputSchema,
    runtimeSecretBindSchema,
    runtimeSecretRevokeInputSchema,
    runtimeSecretRevokeSchema,
    runtimeSecretWriteInputSchema,
    runtimeSecretWriteSchema,
    type RuntimeSecretBind,
    type RuntimeSecretRevoke,
    type RuntimeSecretWrite,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimeSecretWriteInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeSecretWriteInvalidArgumentError'
    }
}

export type RuntimeSecretWriteServiceShape = {
    readonly write: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretWrite,
        RuntimeSecretWriteInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly bind: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretBind,
        RuntimeSecretWriteInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly revoke: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretRevoke,
        RuntimeSecretWriteInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

/** Node-agent proxy for H03 app secret write/bind/revoke domain routes. */
export class RuntimeSecretWriteServiceImpl implements RuntimeSecretWriteServiceShape {
    write(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSecretWriteServiceShape['write']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretWriteInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretWriteInvalidArgumentError(
                        'invalid_secret_write_input',
                        'Secret write request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secrets/write',
                method: 'POST',
                scopes: ['secrets.write'],
                schema: runtimeSecretWriteSchema,
                body: parsed.data,
            })
        })
    }

    bind(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSecretWriteServiceShape['bind']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretBindInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretWriteInvalidArgumentError(
                        'invalid_secret_bind_input',
                        'Secret bind request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secrets/bind',
                method: 'POST',
                scopes: ['secrets.write'],
                schema: runtimeSecretBindSchema,
                body: parsed.data,
            })
        })
    }

    revoke(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSecretWriteServiceShape['revoke']> {
        return Effect.gen(function* () {
            const parsed = runtimeSecretRevokeInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSecretWriteInvalidArgumentError(
                        'invalid_secret_revoke_input',
                        'Secret revoke request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secrets/revoke',
                method: 'POST',
                scopes: ['secrets.write'],
                schema: runtimeSecretRevokeSchema,
                body: parsed.data,
            })
        })
    }
}

export class RuntimeSecretWriteService extends Context.Service<
    RuntimeSecretWriteService,
    RuntimeSecretWriteServiceShape
>()('node-agent/RuntimeSecretWriteService') {
    static readonly live = RuntimeSecretWriteServiceImpl
}
