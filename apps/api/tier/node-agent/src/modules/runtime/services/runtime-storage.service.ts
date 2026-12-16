import { Context, Effect } from 'effect'

import {
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStoragePresignInputSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeStorageCredentialRedeem,
    type RuntimeStoragePresign,
    type RuntimeStorageVolumes,
} from './runtime-domain-gateway.service'

export class RuntimeStorageInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeStorageInvalidArgumentError'
    }
}

export type RuntimeStorageServiceShape = {
    readonly volumes: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeStorageVolumes,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly presignGet: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeStoragePresign,
        RuntimeStorageInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly presignPut: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeStoragePresign,
        RuntimeStorageInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly credentialRedeem: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeStorageCredentialRedeem,
        RuntimeStorageInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeStorageServiceImpl implements RuntimeStorageServiceShape {
    volumes(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeStorageServiceShape['volumes']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getStorageVolumes(call)
        })
    }

    presignGet(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeStorageServiceShape['presignGet']> {
        return Effect.gen(function* () {
            const parsed = runtimeStoragePresignInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeStorageInvalidArgumentError(
                        'invalid_presign_input',
                        'Storage presign request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.presignStorageGet(call, parsed.data)
        })
    }

    presignPut(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeStorageServiceShape['presignPut']> {
        return Effect.gen(function* () {
            const parsed = runtimeStoragePresignInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeStorageInvalidArgumentError(
                        'invalid_presign_input',
                        'Storage presign request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.presignStoragePut(call, parsed.data)
        })
    }

    credentialRedeem(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeStorageServiceShape['credentialRedeem']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeStorageCredentialRedeemInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeStorageInvalidArgumentError(
                        'invalid_credential_redeem_input',
                        'Storage credential redeem request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.redeemStorageCredential(call, parsed.data)
        })
    }
}

export class RuntimeStorageService extends Context.Service<
    RuntimeStorageService,
    RuntimeStorageServiceShape
>()('node-agent/RuntimeStorageService') {
    static readonly live = RuntimeStorageServiceImpl
}
