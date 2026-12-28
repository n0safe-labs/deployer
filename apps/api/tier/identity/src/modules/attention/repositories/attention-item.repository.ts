import {
    and,
    desc,
    eq,
    inArray,
    isNull,
    lte,
    notInArray,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityAttentionItemRow,
    IdentityAttentionItemSourceType,
    IdentityAttentionSharedWrite,
    IdentityAttentionUserPatch,
    IdentityAttentionUserWrite,
} from '@deployer/identity-contracts'
import {
    attentionItems,
    type AttentionItemRow,
} from '@deployer/schema/global/platform/attention-item'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The queue is one row per open condition; a page this wide is already generous. */
const ROW_CAP = 2_000

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toAttentionRow = (row: AttentionItemRow): IdentityAttentionItemRow => ({
    userId: row.userId,
    conditionId: row.conditionId,
    fingerprint: row.fingerprint,
    kind: row.kind,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    projectId: row.projectId,
    serviceId: row.serviceId,
    severity: row.severity,
    title: row.title,
    detail: row.detail,
    href: row.href,
    ownerCapability: row.ownerCapability,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    seenAt: iso(row.seenAt),
    snoozedUntil: iso(row.snoozedUntil),
    dismissedAt: iso(row.dismissedAt),
    resolvedAt: iso(row.resolvedAt),
})

function toSharedInsert(row: IdentityAttentionSharedWrite) {
    return {
        userId: null,
        conditionId: row.conditionId,
        fingerprint: row.fingerprint,
        kind: row.kind,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        severity: row.severity,
        title: row.title,
        detail: row.detail,
        href: row.href,
        ownerCapability: row.ownerCapability,
        firstSeenAt: new Date(row.firstSeenAt),
        lastSeenAt: new Date(row.lastSeenAt),
        resolvedAt: row.resolvedAt === null ? null : new Date(row.resolvedAt),
    }
}

function toUserInsert(row: IdentityAttentionUserWrite) {
    return {
        ...toSharedInsert(row),
        userId: row.userId,
        seenAt: row.seenAt === null ? null : new Date(row.seenAt),
        snoozedUntil:
            row.snoozedUntil === null ? null : new Date(row.snoozedUntil),
        dismissedAt:
            row.dismissedAt === null ? null : new Date(row.dismissedAt),
    }
}

/** The display columns a quiet write refreshes from the shared row it copied. */
const REFRESHED_COLUMNS = {
    conditionId: sql`excluded."condition_id"`,
    kind: sql`excluded."kind"`,
    sourceType: sql`excluded."source_type"`,
    sourceId: sql`excluded."source_id"`,
    projectId: sql`excluded."project_id"`,
    serviceId: sql`excluded."service_id"`,
    severity: sql`excluded."severity"`,
    title: sql`excluded."title"`,
    detail: sql`excluded."detail"`,
    href: sql`excluded."href"`,
    ownerCapability: sql`excluded."owner_capability"`,
    resolvedAt: sql`excluded."resolved_at"`,
} as const

export type AttentionItemRepositoryShape = {
    readonly listShared: () => Effect.Effect<
        { readonly rows: IdentityAttentionItemRow[] },
        StorageFailure,
        DatabasePort
    >
    readonly listUserRows: (
        userId: string
    ) => Effect.Effect<
        { readonly rows: IdentityAttentionItemRow[] },
        StorageFailure,
        DatabasePort
    >
    readonly findShared: (
        fingerprint: string
    ) => Effect.Effect<
        IdentityAttentionItemRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertShared: (input: {
        readonly rows: readonly IdentityAttentionSharedWrite[]
        readonly reopen: boolean
    }) => Effect.Effect<
        { readonly written: number },
        StorageFailure,
        DatabasePort
    >
    readonly upsertUserRows: (input: {
        readonly rows: readonly IdentityAttentionUserWrite[]
        readonly patch: IdentityAttentionUserPatch
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly updateUserState: (input: {
        readonly userId: string
        readonly fingerprint: string
        readonly patch: IdentityAttentionUserPatch
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly resolveAbsent: (input: {
        readonly fingerprints: readonly string[]
        readonly sourceTypes: readonly IdentityAttentionItemSourceType[]
        readonly at: Date
    }) => Effect.Effect<
        { readonly resolved: number },
        StorageFailure,
        DatabasePort
    >
    readonly resolveSource: (input: {
        readonly sourceType: IdentityAttentionItemSourceType
        readonly sourceId: string
        readonly at: Date
    }) => Effect.Effect<
        { readonly resolved: number },
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the persisted operations-inbox `attention_items` rows. */
export class AttentionItemRepository extends Context.Service<
    AttentionItemRepository,
    AttentionItemRepositoryShape
>()('identity/AttentionItemRepository') {
    static readonly live = class AttentionItemRepositoryImpl implements AttentionItemRepositoryShape {
        listShared(): ReturnType<AttentionItemRepositoryShape['listShared']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(attentionItems)
                            .where(
                                and(
                                    isNull(attentionItems.userId),
                                    isNull(attentionItems.resolvedAt)
                                )
                            )
                            .orderBy(desc(attentionItems.lastSeenAt))
                            .limit(ROW_CAP)
                        return { rows: rows.map(toAttentionRow) }
                    })
                )
            })
        }

        listUserRows(
            userId: string
        ): ReturnType<AttentionItemRepositoryShape['listUserRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(attentionItems)
                            .where(eq(attentionItems.userId, userId))
                            .orderBy(desc(attentionItems.lastSeenAt))
                            .limit(ROW_CAP)
                        return { rows: rows.map(toAttentionRow) }
                    })
                )
            })
        }

        findShared(
            fingerprint: string
        ): ReturnType<AttentionItemRepositoryShape['findShared']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(attentionItems)
                            .where(
                                and(
                                    isNull(attentionItems.userId),
                                    eq(
                                        attentionItems.fingerprint,
                                        fingerprint
                                    )
                                )
                            )
                            .limit(1)
                        return row === undefined
                            ? null
                            : toAttentionRow(row)
                    })
                )
            })
        }

        upsertShared(input: {
            readonly rows: readonly IdentityAttentionSharedWrite[]
            readonly reopen: boolean
        }): ReturnType<AttentionItemRepositoryShape['upsertShared']> {
            if (input.rows.length === 0) return Effect.succeed({ written: 0 })
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const written = yield* db
                            .insert(attentionItems)
                            .values(input.rows.map(toSharedInsert))
                            .onConflictDoUpdate({
                                target: attentionItems.fingerprint,
                                targetWhere: sql`${attentionItems.userId} is null`,
                                set: {
                                    ...REFRESHED_COLUMNS,
                                    firstSeenAt: sql`${attentionItems.firstSeenAt}`,
                                    lastSeenAt: sql`greatest(${attentionItems.lastSeenAt}, excluded."last_seen_at")`,
                                    resolvedAt: input.reopen
                                        ? sql`null`
                                        : sql`${attentionItems.resolvedAt}`,
                                    updatedAt: new Date(),
                                },
                            })
                            .returning({ id: attentionItems.id })
                        return { written: written.length }
                    })
                )
            })
        }

        upsertUserRows(input: {
            readonly rows: readonly IdentityAttentionUserWrite[]
            readonly patch: IdentityAttentionUserPatch
        }): ReturnType<AttentionItemRepositoryShape['upsertUserRows']> {
            if (input.rows.length === 0) return Effect.void
            const { patch } = input
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(attentionItems)
                        .values(input.rows.map(toUserInsert))
                        .onConflictDoUpdate({
                            target: [
                                attentionItems.userId,
                                attentionItems.fingerprint,
                            ],
                            targetWhere: sql`${attentionItems.userId} is not null`,
                            set: {
                                ...REFRESHED_COLUMNS,
                                ...(patch.seenAt === undefined
                                    ? {}
                                    : { seenAt: sql`excluded."seen_at"` }),
                                ...(patch.snoozedUntil === undefined
                                    ? {}
                                    : {
                                          snoozedUntil: sql`excluded."snoozed_until"`,
                                      }),
                                ...(patch.dismissedAt === undefined
                                    ? {}
                                    : {
                                          dismissedAt: sql`excluded."dismissed_at"`,
                                      }),
                                updatedAt: new Date(),
                            },
                        })
                ).pipe(Effect.asVoid)
            })
        }

        updateUserState(input: {
            readonly userId: string
            readonly fingerprint: string
            readonly patch: IdentityAttentionUserPatch
        }): ReturnType<AttentionItemRepositoryShape['updateUserState']> {
            const { patch } = input
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(attentionItems)
                        .set({
                            ...(patch.seenAt === undefined
                                ? {}
                                : {
                                      seenAt:
                                          patch.seenAt === null
                                              ? null
                                              : new Date(patch.seenAt),
                                  }),
                            ...(patch.snoozedUntil === undefined
                                ? {}
                                : {
                                      snoozedUntil:
                                          patch.snoozedUntil === null
                                              ? null
                                              : new Date(patch.snoozedUntil),
                                  }),
                            ...(patch.dismissedAt === undefined
                                ? {}
                                : {
                                      dismissedAt:
                                          patch.dismissedAt === null
                                              ? null
                                              : new Date(patch.dismissedAt),
                                  }),
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(attentionItems.userId, input.userId),
                                eq(
                                    attentionItems.fingerprint,
                                    input.fingerprint
                                )
                            )
                        )
                ).pipe(Effect.asVoid)
            })
        }

        resolveAbsent(input: {
            readonly fingerprints: readonly string[]
            readonly sourceTypes: readonly IdentityAttentionItemSourceType[]
            readonly at: Date
        }): ReturnType<AttentionItemRepositoryShape['resolveAbsent']> {
            if (input.sourceTypes.length === 0) {
                return Effect.succeed({ resolved: 0 })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const written = yield* db
                            .update(attentionItems)
                            .set({ resolvedAt: input.at, updatedAt: input.at })
                            .where(
                                and(
                                    isNull(attentionItems.userId),
                                    isNull(attentionItems.resolvedAt),
                                    inArray(attentionItems.sourceType, [
                                        ...input.sourceTypes,
                                    ]),
                                    input.fingerprints.length === 0
                                        ? undefined
                                        : notInArray(
                                              attentionItems.fingerprint,
                                              [...input.fingerprints]
                                          )
                                )
                            )
                            .returning({ id: attentionItems.id })
                        return { resolved: written.length }
                    })
                )
            })
        }

        resolveSource(input: {
            readonly sourceType: IdentityAttentionItemSourceType
            readonly sourceId: string
            readonly at: Date
        }): ReturnType<AttentionItemRepositoryShape['resolveSource']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const written = yield* db
                            .update(attentionItems)
                            .set({ resolvedAt: input.at, updatedAt: input.at })
                            .where(
                                and(
                                    isNull(attentionItems.userId),
                                    isNull(attentionItems.resolvedAt),
                                    eq(
                                        attentionItems.sourceType,
                                        input.sourceType
                                    ),
                                    eq(
                                        attentionItems.sourceId,
                                        input.sourceId
                                    ),
                                    lte(
                                        attentionItems.firstSeenAt,
                                        input.at
                                    )
                                )
                            )
                            .returning({ id: attentionItems.id })
                        return { resolved: written.length }
                    })
                )
            })
        }
    }
}

export { toAttentionRow }
