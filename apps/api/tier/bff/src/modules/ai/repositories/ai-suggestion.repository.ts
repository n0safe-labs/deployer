import { and, count, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    aiSuggestions,
    type AiSuggestionEvidence,
    type AiSuggestionInputKind,
    type AiSuggestionInputRef,
    type AiSuggestionKind,
    type AiSuggestionRow,
    type AiSuggestionStatus,
} from '@deployer/schema/global/platform/ai-suggestion'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The suggestion store.
 *
 * ── WHY EVERY READ TAKES THE ACTOR ────────────────────────────────────────
 * A suggestion quotes an incident's evidence, so it belongs to the person who
 * asked. There is no cross-person list and no "platform admin sees all": an
 * incident is already operator-scoped, and a support engineer's pasted log
 * excerpt must not become another tenant's data because it was stored. The
 * actor id is a required argument on every method, not a filter a caller may
 * forget.
 *
 * ── WHY THE INPUT FILTER IS IN SQL ────────────────────────────────────────
 * `input_ref` is jsonb because the three request shapes differ. Filtering by
 * `->>'releaseId'` keeps the page bounded in the database instead of loading a
 * person's history and discarding most of it in memory.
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
    ) => Effect.Effect<AiSuggestionRow, StorageFailure, DatabasePort>
    readonly findForActor: (
        actorId: string,
        id: string
    ) => Effect.Effect<AiSuggestionRow | null, StorageFailure, DatabasePort>
    readonly list: (
        filter: AiSuggestionFilter
    ) => Effect.Effect<AiSuggestionPage, StorageFailure, DatabasePort>
}

/** The conditions a page shares between its rows and its count. */
function whereOf(filter: AiSuggestionFilter) {
    return and(
        eq(aiSuggestions.actorId, filter.actorId),
        filter.kind === undefined
            ? undefined
            : eq(aiSuggestions.kind, filter.kind),
        filter.inputKind === undefined
            ? undefined
            : eq(aiSuggestions.inputKind, filter.inputKind),
        filter.releaseId === undefined
            ? undefined
            : sql`${aiSuggestions.inputRef}->>'releaseId' = ${filter.releaseId}`,
        filter.incidentId === undefined
            ? undefined
            : sql`${aiSuggestions.inputRef}->>'incidentId' = ${filter.incidentId}`
    )
}

export class AiSuggestionRepository extends Context.Service<
    AiSuggestionRepository,
    AiSuggestionRepositoryShape
>()('bff/AiSuggestionRepository') {
    static readonly live = class AiSuggestionRepositoryImpl implements AiSuggestionRepositoryShape {
        create(
            input: NewAiSuggestion
        ): ReturnType<AiSuggestionRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(aiSuggestions)
                        .values(input)
                        .returning()
                    if (row === undefined) {
                        throw new Error('the suggestion insert returned no row')
                    }
                    return row
                })
            })
        }

        findForActor(
            actorId: string,
            id: string
        ): ReturnType<AiSuggestionRepositoryShape['findForActor']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(aiSuggestions)
                        .where(
                            and(
                                eq(aiSuggestions.actorId, actorId),
                                eq(aiSuggestions.id, id)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        list(
            filter: AiSuggestionFilter
        ): ReturnType<AiSuggestionRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const where = whereOf(filter)
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(aiSuggestions)
                        .where(where)
                        .orderBy(desc(aiSuggestions.createdAt))
                        .limit(filter.limit)
                        .offset(filter.offset)
                    const [totals] = await db
                        .select({ value: count() })
                        .from(aiSuggestions)
                        .where(where)
                    return { rows, total: totals?.value ?? 0 }
                })
            })
        }
    }
}
