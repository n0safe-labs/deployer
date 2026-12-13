import { and, desc, eq, gte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    aiUsageEvents,
    type AiUsageEventRow,
    type AiUsageOutcome,
} from '@deployer/schema/global/platform/ai-usage'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The AI usage ledger store.
 *
 * ── WHY ONE ROW IS WRITTEN PER ATTEMPT ────────────────────────────────────
 * The ledger is the answer to "what did this cost" and "why did it refuse"
 * over the same window. A refusal before a provider call still occupies a row
 * (zero tokens); a provider failure keeps its row so a latency or billing
 * dispute has evidence. Nothing here updates or deletes: it is append-only,
 * like the audit tables it sits beside.
 *
 * ── WHY THE WINDOW READ IS BOUNDED ────────────────────────────────────────
 * A summary must not scan the whole ledger for an arbitrary window. The caller
 * asks for a cap, and `bounded` in its answer says whether the cap was hit so
 * the screen can say "the totals cover the newest N attempts".
 */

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
    ) => Effect.Effect<AiUsageEventRow, StorageFailure, DatabasePort>
    /** Newest first, since `since`, at most `limit` rows. */
    readonly window: (
        actorId: string,
        since: Date,
        limit: number
    ) => Effect.Effect<readonly AiUsageEventRow[], StorageFailure, DatabasePort>
}

export class AiUsageRepository extends Context.Service<
    AiUsageRepository,
    AiUsageRepositoryShape
>()('bff/AiUsageRepository') {
    static readonly live = class AiUsageRepositoryImpl implements AiUsageRepositoryShape {
        create(
            input: NewAiUsageEvent
        ): ReturnType<AiUsageRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(aiUsageEvents)
                        .values(input)
                        .returning()
                    if (row === undefined) {
                        throw new Error('the usage insert returned no row')
                    }
                    return row
                })
            })
        }

        window(
            actorId: string,
            since: Date,
            limit: number
        ): ReturnType<AiUsageRepositoryShape['window']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(aiUsageEvents)
                        .where(
                            and(
                                eq(aiUsageEvents.actorId, actorId),
                                gte(aiUsageEvents.createdAt, since)
                            )
                        )
                        .orderBy(desc(aiUsageEvents.createdAt))
                        .limit(limit)
                )
            })
        }
    }
}
