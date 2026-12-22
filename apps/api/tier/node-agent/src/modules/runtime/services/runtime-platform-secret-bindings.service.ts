import { Context, Effect } from 'effect'

import {
    runtimePlatformSecretBindingsListQuerySchema,
    runtimePlatformSecretBindingsListSchema,
    runtimeSecretBindingResolveInputSchema,
    runtimeSecretBindingResolveSchema,
    runtimeStepUpIssueInputSchema,
    runtimeStepUpProofSchema,
    type RuntimePlatformSecretBindingsList,
    type RuntimeSecretBindingResolve,
    type RuntimeStepUpProof,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimePlatformSecretBindingsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimePlatformSecretBindingsInvalidArgumentError'
    }
}

export type RuntimePlatformSecretBindingsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimePlatformSecretBindingsList,
        RuntimePlatformSecretBindingsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly resolve: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSecretBindingResolve,
        RuntimePlatformSecretBindingsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly issueStepUp: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeStepUpProof,
        RuntimePlatformSecretBindingsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimePlatformSecretBindingsServiceImpl implements RuntimePlatformSecretBindingsServiceShape {
    list(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimePlatformSecretBindingsServiceShape['list']> {
        return Effect.gen(function* () {
            const parsed =
                runtimePlatformSecretBindingsListQuerySchema.safeParse(
                    query ?? {}
                )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimePlatformSecretBindingsInvalidArgumentError(
                        'invalid_query',
                        'Secret bindings list query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secret-bindings',
                scopes: ['secrets.metadata'],
                schema: runtimePlatformSecretBindingsListSchema,
                query: {
                    limit: parsed.data.limit,
                    cursor: parsed.data.cursor,
                    status: parsed.data.status,
                },
            })
        })
    }

    resolve(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimePlatformSecretBindingsServiceShape['resolve']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeSecretBindingResolveInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimePlatformSecretBindingsInvalidArgumentError(
                        'invalid_resolve_input',
                        'Secret binding resolve request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secret-bindings/resolve',
                method: 'POST',
                scopes: ['secrets.read'],
                schema: runtimeSecretBindingResolveSchema,
                body: parsed.data,
            })
        })
    }

    issueStepUp(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimePlatformSecretBindingsServiceShape['issueStepUp']> {
        return Effect.gen(function* () {
            const parsed = runtimeStepUpIssueInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimePlatformSecretBindingsInvalidArgumentError(
                        'invalid_step_up_input',
                        'Step-up issue request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            const scope =
                parsed.data.action === 'secret.bind' ||
                parsed.data.action === 'secret.write'
                    ? 'secrets.write'
                    : 'secrets.read'
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/secrets/step-up',
                method: 'POST',
                scopes: [scope],
                schema: runtimeStepUpProofSchema,
                body: parsed.data,
            })
        })
    }
}

export class RuntimePlatformSecretBindingsService extends Context.Service<
    RuntimePlatformSecretBindingsService,
    RuntimePlatformSecretBindingsServiceShape
>()('node-agent/RuntimePlatformSecretBindingsService') {
    static readonly live = RuntimePlatformSecretBindingsServiceImpl
}
