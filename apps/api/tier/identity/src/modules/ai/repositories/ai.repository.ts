import { and, count, desc, eq, gte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityAiControlSetInput,
    IdentityAiRuntimeControlRow,
    IdentityAiSuggestionCreateInput,
    IdentityAiSuggestionListInput,
    IdentityAiSuggestionPage,
    IdentityAiSuggestionRow,
    IdentityAiUsageEventCreateInput,
    IdentityAiUsageEventRow,
} from '@deployer/identity-contracts'
import {
    aiRuntimeControls,
} from '@deployer/schema/global/platform/ai-runtime-control'
import {
    aiSuggestions,
} from '@deployer/schema/global/platform/ai-suggestion'
import {
    aiUsageEvents,
} from '@deployer/schema/global/platform/ai-usage'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const GLOBAL_CONTROL_ID = 'global'

function suggestionWhere(filter: IdentityAiSuggestionListInput) {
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

export type AiRepositoryShape = {
    readonly getControl: () => Effect.Effect<
        IdentityAiRuntimeControlRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly setControl: (
        input: IdentityAiControlSetInput
    ) => Effect.Effect<
        IdentityAiRuntimeControlRow,
        StorageFailure,
        DatabasePort
    >
    readonly createSuggestion: (
        input: IdentityAiSuggestionCreateInput
    ) => Effect.Effect<
        IdentityAiSuggestionRow,
        StorageFailure,
        DatabasePort
    >
    readonly findSuggestionForActor: (input: {
        readonly actorId: string
        readonly id: string
    }) => Effect.Effect<
        IdentityAiSuggestionRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listSuggestions: (
        filter: IdentityAiSuggestionListInput
    ) => Effect.Effect<
        IdentityAiSuggestionPage,
        StorageFailure,
        DatabasePort
    >
    readonly createUsage: (
        input: IdentityAiUsageEventCreateInput
    ) => Effect.Effect<
        IdentityAiUsageEventRow,
        StorageFailure,
        DatabasePort
    >
    readonly usageWindow: (input: {
        readonly actorId: string
        readonly since: Date
        readonly limit: number
    }) => Effect.Effect<
        { readonly rows: IdentityAiUsageEventRow[] },
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the AI control row, suggestion ledger and usage ledger. */
export class AiRepository extends Context.Service<
    AiRepository,
    AiRepositoryShape
>()('identity/AiRepository') {
    static readonly live = class AiRepositoryImpl implements AiRepositoryShape {
        getControl(): ReturnType<AiRepositoryShape['getControl']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(aiRuntimeControls)
                            .where(
                                eq(aiRuntimeControls.id, GLOBAL_CONTROL_ID)
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        setControl(
            input: IdentityAiControlSetInput
        ): ReturnType<AiRepositoryShape['setControl']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const [row] = yield* db
                            .insert(aiRuntimeControls)
                            .values({
                                id: GLOBAL_CONTROL_ID,
                                enabled: input.enabled,
                                reason: input.reason,
                                updatedBy: input.updatedBy,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: aiRuntimeControls.id,
                                set: {
                                    enabled: input.enabled,
                                    reason: input.reason,
                                    updatedBy: input.updatedBy,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'the AI control upsert returned no row'
                                    ),
                                })
                            )
                        }
                        return row
                    })
                )
            })
        }

        createSuggestion(
            input: IdentityAiSuggestionCreateInput
        ): ReturnType<AiRepositoryShape['createSuggestion']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(aiSuggestions)
                            .values(input)
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'the suggestion insert returned no row'
                                    ),
                                })
                            )
                        }
                        return row
                    })
                )
            })
        }

        findSuggestionForActor(input: {
            readonly actorId: string
            readonly id: string
        }): ReturnType<AiRepositoryShape['findSuggestionForActor']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(aiSuggestions)
                            .where(
                                and(
                                    eq(aiSuggestions.actorId, input.actorId),
                                    eq(aiSuggestions.id, input.id)
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        listSuggestions(
            filter: IdentityAiSuggestionListInput
        ): ReturnType<AiRepositoryShape['listSuggestions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const where = suggestionWhere(filter)
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(aiSuggestions)
                            .where(where)
                            .orderBy(desc(aiSuggestions.createdAt))
                            .limit(filter.limit)
                            .offset(filter.offset)
                        const [totals] = yield* db
                            .select({ value: count() })
                            .from(aiSuggestions)
                            .where(where)
                        return {
                            rows: [...rows],
                            total: totals?.value ?? 0,
                        }
                    })
                )
            })
        }

        createUsage(
            input: IdentityAiUsageEventCreateInput
        ): ReturnType<AiRepositoryShape['createUsage']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(aiUsageEvents)
                            .values(input)
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'the usage insert returned no row'
                                    ),
                                })
                            )
                        }
                        return row
                    })
                )
            })
        }

        usageWindow(input: {
            readonly actorId: string
            readonly since: Date
            readonly limit: number
        }): ReturnType<AiRepositoryShape['usageWindow']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(aiUsageEvents)
                            .where(
                                and(
                                    eq(aiUsageEvents.actorId, input.actorId),
                                    gte(aiUsageEvents.createdAt, input.since)
                                )
                            )
                            .orderBy(desc(aiUsageEvents.createdAt))
                            .limit(input.limit)
                        return { rows: [...rows] }
                    })
                )
            })
        }
    }
}
