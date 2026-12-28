import { Context, Effect } from 'effect'

import type {
    IdentityAiRuntimeControlRow as AiRuntimeControlRow,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

/**
 * The AI kill switch store.
 *
 * The orchestrator/identity platform host owns `ai_runtime_control`; this
 * adapter reads and writes it through identity's peer-only internal contract.
 */

export type AiControlWrite = {
    readonly enabled: boolean
    readonly reason: string | null
    /** The administrator's user id; the row says who turned it off. */
    readonly updatedBy: string
}

export type AiControlRepositoryShape = {
    readonly get: () => Effect.Effect<
        AiRuntimeControlRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly set: (
        write: AiControlWrite
    ) => Effect.Effect<
        AiRuntimeControlRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

export class AiControlRepository extends Context.Service<
    AiControlRepository,
    AiControlRepositoryShape
>()('bff/AiControlRepository') {
    static readonly live = class AiControlRepositoryImpl implements AiControlRepositoryShape {
        get(): ReturnType<AiControlRepositoryShape['get']> {
            return callIdentityInternal((client) =>
                client.getAiRuntimeControl({})
            )
        }

        set(
            write: AiControlWrite
        ): ReturnType<AiControlRepositoryShape['set']> {
            return callIdentityInternal((client) =>
                client.setAiRuntimeControl(write)
            )
        }
    }
}
