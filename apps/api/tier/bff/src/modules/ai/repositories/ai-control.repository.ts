import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    aiRuntimeControls,
    type AiRuntimeControlRow,
} from '@deployer/schema/global/platform/ai-runtime-control'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The AI kill switch store.
 *
 * ── WHY A MISSING ROW IS `null`, NOT AN ERROR ─────────────────────────────
 * The migration seeds `global`, but a fresh volume restored from a dump that
 * predates it may not have the row yet. "Nobody has expressed an opinion" must
 * mean enabled, not "the assistant crashed". The service maps `null` to the
 * factory state, and the switch's first write inserts the row.
 *
 * ── WHY THE WRITE IS AN UPSERT ────────────────────────────────────────────
 * Two administrators flipping the switch at once must converge on one row. The
 * conflict target is the singleton key, so the second write updates the first
 * instead of failing on the primary key.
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
        DatabasePort
    >
    readonly set: (
        write: AiControlWrite
    ) => Effect.Effect<AiRuntimeControlRow, StorageFailure, DatabasePort>
}

const GLOBAL_CONTROL_ID = 'global'

export class AiControlRepository extends Context.Service<
    AiControlRepository,
    AiControlRepositoryShape
>()('bff/AiControlRepository') {
    static readonly live = class AiControlRepositoryImpl implements AiControlRepositoryShape {
        get(): ReturnType<AiControlRepositoryShape['get']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(aiRuntimeControls)
                        .where(eq(aiRuntimeControls.id, GLOBAL_CONTROL_ID))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        set(
            write: AiControlWrite
        ): ReturnType<AiControlRepositoryShape['set']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const now = new Date()
                    const [row] = await db
                        .insert(aiRuntimeControls)
                        .values({
                            id: GLOBAL_CONTROL_ID,
                            enabled: write.enabled,
                            reason: write.reason,
                            updatedBy: write.updatedBy,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: aiRuntimeControls.id,
                            set: {
                                enabled: write.enabled,
                                reason: write.reason,
                                updatedBy: write.updatedBy,
                                updatedAt: now,
                            },
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error('the AI control upsert returned no row')
                    }
                    return row
                })
            })
        }
    }
}
