import { Context, Effect } from 'effect'

import type {
    IdentityAiSuggestionEvidence as AiSuggestionEvidence,
    IdentityAiSuggestionInputKind as AiSuggestionInputKind,
    IdentityAiSuggestionInputRef as AiSuggestionInputRef,
    IdentityAiSuggestionKind as AiSuggestionKind,
    IdentityAiSuggestionRow as AiSuggestionRow,
    IdentityAiSuggestionStatus as AiSuggestionStatus,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

/**
 * The suggestion store, owned by identity and reached through its peer-only
 * internal contract. Every read still names the acting person.
 */

export type NewAiSuggestion = {
    readonly kind: AiSuggestionKind
    readonly inputKind: AiSuggestionInputKind
    readonly inputRef: AiSuggestionInputRef
    readonly inputHash: string
    readonly actorId: string
    readonly provider: string
    readonly model: string
    readonly status: AiSuggestionStatus
    readonly refusalCode: string | null
    readonly suggestion: string | null
    readonly evidence: AiSuggestionEvidence[] | null
    readonly promptChars: number
    readonly redactionCount: number
    readonly truncated: boolean
    readonly promptHash: string | null
    readonly promptTokens: number | null
    readonly completionTokens: number | null
    readonly latencyMs: number
    readonly costUsd: number | null
}

export type AiSuggestionFilter = {
    readonly actorId: string
    readonly kind?: AiSuggestionKind | undefined
    readonly inputKind?: AiSuggestionInputKind | undefined
    readonly releaseId?: string | undefined
    readonly incidentId?: string | undefined
    readonly limit: number
    readonly offset: number
}

export type AiSuggestionPage = {
    readonly rows: readonly AiSuggestionRow[]
    readonly total: number
}

export type AiSuggestionRepositoryShape = {
    readonly create: (
        input: NewAiSuggestion
    ) => Effect.Effect<
        AiSuggestionRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findForActor: (
        actorId: string,
        id: string
    ) => Effect.Effect<
        AiSuggestionRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly list: (
        filter: AiSuggestionFilter
    ) => Effect.Effect<
        AiSuggestionPage,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

export class AiSuggestionRepository extends Context.Service<
    AiSuggestionRepository,
    AiSuggestionRepositoryShape
>()('bff/AiSuggestionRepository') {
    static readonly live = class AiSuggestionRepositoryImpl implements AiSuggestionRepositoryShape {
        create(
            input: NewAiSuggestion
        ): ReturnType<AiSuggestionRepositoryShape['create']> {
            return callIdentityInternal((client) =>
                client.createAiSuggestion({
                    kind: input.kind,
                    inputKind: input.inputKind,
                    inputRef: { ...input.inputRef },
                    inputHash: input.inputHash,
                    actorId: input.actorId,
                    provider: input.provider,
                    model: input.model,
                    status: input.status,
                    refusalCode: input.refusalCode,
                    suggestion: input.suggestion,
                    evidence:
                        input.evidence === null
                            ? null
                            : input.evidence.map((entry) => ({ ...entry })),
                    promptChars: input.promptChars,
                    redactionCount: input.redactionCount,
                    truncated: input.truncated,
                    promptHash: input.promptHash,
                    promptTokens: input.promptTokens,
                    completionTokens: input.completionTokens,
                    latencyMs: input.latencyMs,
                    costUsd: input.costUsd,
                })
            )
        }

        findForActor(
            actorId: string,
            id: string
        ): ReturnType<AiSuggestionRepositoryShape['findForActor']> {
            return callIdentityInternal((client) =>
                client.findAiSuggestionForActor({ actorId, id })
            )
        }

        list(
            filter: AiSuggestionFilter
        ): ReturnType<AiSuggestionRepositoryShape['list']> {
            return callIdentityInternal((client) =>
                client.listAiSuggestions({
                    actorId: filter.actorId,
                    ...(filter.kind === undefined
                        ? {}
                        : { kind: filter.kind }),
                    ...(filter.inputKind === undefined
                        ? {}
                        : { inputKind: filter.inputKind }),
                    ...(filter.releaseId === undefined
                        ? {}
                        : { releaseId: filter.releaseId }),
                    ...(filter.incidentId === undefined
                        ? {}
                        : { incidentId: filter.incidentId }),
                    limit: filter.limit,
                    offset: filter.offset,
                })
            )
        }
    }
}
