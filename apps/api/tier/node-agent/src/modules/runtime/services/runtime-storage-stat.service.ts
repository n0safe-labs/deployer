import { Context, Effect } from 'effect'

import {
    runtimeStorageFreeSpaceQuerySchema,
    runtimeStorageVolumeStatsSchema,
    type RuntimeStorageVolumeStats,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimeStorageStatInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeStorageStatInvalidArgumentError'
    }
}

export type RuntimeStorageStatServiceShape = {
    readonly freeSpace: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeStorageVolumeStats,
        RuntimeStorageStatInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeStorageStatServiceImpl implements RuntimeStorageStatServiceShape {
    freeSpace(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeStorageStatServiceShape['freeSpace']> {
        return Effect.gen(function* () {
            const parsed = runtimeStorageFreeSpaceQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeStorageStatInvalidArgumentError(
                        'invalid_query',
                        'Storage free-space query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/storage/free-space',
                scopes: ['storage.read'],
                schema: runtimeStorageVolumeStatsSchema,
                query: {
                    staleAfterMs: parsed.data.staleAfterMs,
                    ...(parsed.data.volumeName === undefined
                        ? {}
                        : { volumeName: parsed.data.volumeName }),
                    ...(parsed.data.warnFreeBytes === undefined
                        ? {}
                        : { warnFreeBytes: parsed.data.warnFreeBytes }),
                    ...(parsed.data.warnFreePercent === undefined
                        ? {}
                        : { warnFreePercent: parsed.data.warnFreePercent }),
                },
            })
        })
    }
}

/** Node-agent storage free-space stat: delegates to runtime-tier with signed delegation. */
export class RuntimeStorageStatService extends Context.Service<
    RuntimeStorageStatService,
    RuntimeStorageStatServiceShape
>()('node-agent/RuntimeStorageStatService') {
    static readonly live = RuntimeStorageStatServiceImpl
}
