import { Context, Effect } from 'effect'

import type {
    IdentityAiUsageEventRow as AiUsageEventRow,
    IdentityAiUsageOutcome as AiUsageOutcome,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

/** The AI usage ledger store, owned by identity. */

export type NewAiUsageEvent = {
    readonly suggestionId: string | null
    readonly actorId: string
    readonly kind: string
    readonly provider: string
    readonly model: string
    readonly inputTokens: number | null
    readonly outputTokens: number | null
    readonly costUsd: number | null
    readonly latencyMs: number
    readonly outcome: AiUsageOutcome
    readonly refusalCode: string | null
}

export type AiUsageRepositoryShape = {
    readonly create: (
        input: NewAiUsageEvent
    ) => Effect.Effect<
        AiUsageEventRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Newest first, since `since`, at most `limit` rows. */
    readonly window: (
        actorId: string,
        since: Date,
        limit: number
    ) => Effect.Effect<
        readonly AiUsageEventRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

export class AiUsageRepository extends Context.Service<
    AiUsageRepository,
    AiUsageRepositoryShape
>()('bff/AiUsageRepository') {
    static readonly live = class AiUsageRepositoryImpl implements AiUsageRepositoryShape {
        create(
            input: NewAiUsageEvent
        ): ReturnType<AiUsageRepositoryShape['create']> {
            return callIdentityInternal((client) =>
                client.createAiUsageEvent(input)
            )
        }

        window(
            actorId: string,
            since: Date,
            limit: number
        ): ReturnType<AiUsageRepositoryShape['window']> {
            return callIdentityInternal((client) =>
                client
                    .listAiUsageWindow({ actorId, since, limit })
                    .pipe(Effect.map((result) => result.rows))
            )
        }
    }
}
