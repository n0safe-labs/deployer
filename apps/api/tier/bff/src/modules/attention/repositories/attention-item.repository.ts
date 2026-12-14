import {
    and,
    desc,
    eq,
    gte,
    inArray,
    isNull,
    lte,
    notInArray,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    accessReviewCampaign,
    accessReviewItem,
} from '@deployer/schema/global/identity/access-review'
import {
    attentionItems,
    type AttentionItemRow,
    type AttentionItemSourceType,
} from '@deployer/schema/global/platform/attention-item'
import {
    notificationChannels,
    notificationDeliveries,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    AccessReviewSignal,
    AttentionAssignTarget,
    AttentionRow,
    AttentionSharedWrite,
    AttentionUserPatch,
    AttentionUserWrite,
    FailedDeliveryRow,
} from '../attention-item.model'

/** The queue is one row per open condition; a page this wide is already generous. */
const ROW_CAP = 2_000

/** One window of failed attempts; the merge collapses them per destination. */
const FAILED_DELIVERY_CAP = 500

const CAMPAIGN_CAP = 500

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

/**
 * The table row as the services read it.
 *
 * Exported for the repository spec: the date ↔ ISO conversion is the one place a
 * timezone bug can hide, and it is testable without a database.
 */
export function toAttentionRow(row: AttentionItemRow): AttentionRow {
    return {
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
        ownerUserId: row.ownerUserId,
        snoozedByUserId: row.snoozedByUserId,
        snoozeReason: row.snoozeReason,
        dismissedAt: iso(row.dismissedAt),
        resolvedAt: iso(row.resolvedAt),
    }
}

function toSharedInsert(row: AttentionSharedWrite) {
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
        ownerUserId: row.ownerUserId ?? null,
        firstSeenAt: new Date(row.firstSeenAt),
        lastSeenAt: new Date(row.lastSeenAt),
        resolvedAt: row.resolvedAt === null ? null : new Date(row.resolvedAt),
    }
}

function toUserInsert(row: AttentionUserWrite) {
    return {
        ...toSharedInsert(row),
        userId: row.userId,
        seenAt: row.seenAt === null ? null : new Date(row.seenAt),
        snoozedUntil:
            row.snoozedUntil === null ? null : new Date(row.snoozedUntil),
        snoozedByUserId: row.snoozedByUserId ?? null,
        snoozeReason: row.snoozeReason ?? null,
        dismissedAt:
            row.dismissedAt === null ? null : new Date(row.dismissedAt),
    }
}

/**
 * The display columns a quiet write refreshes from the shared row it copied.
 *
 * `ownerUserId` is deliberately NOT here: a sync rewrite of the shared row
 * must never erase an assignment, and a per-user override must never erase
 * the shared owner (for a user row the owner is that row's own, moved only
 * by `assignOwner` / an explicit patch). Snooze who/why likewise move only
 * through the patch columns below.
 */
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

/**
 * The store for attention rows.
 *
 * ── WHY THE SHARED UPSERT USES `excluded` FOR EVERY COLUMN ─────────────────
 * The sync writes a batch. Each row carries the evidence of the instant it was
 * observed, so a per-row value in the `SET` clause would apply the last row to
 * all of them. `excluded` is the row being proposed; `first_seen_at` is the one
 * column deliberately NOT refreshed, because it is the condition's age.
 *
 * ── WHY `reopen` IS A FLAG ON THE WRITE ────────────────────────────────────
 * A derived row that reappears is the live source reporting the condition again,
 * so it reopens. An event redelivery is at-least-once traffic: the outbox may
 * hand a consumer a failure envelope AFTER the recovery was processed, and that
 * must not resurrect a resolved row. The flag is how the two callers state which
 * of those they are.
 */
export type AttentionItemRepositoryShape = {
    /** Every open shared condition, newest observation first, bounded. */
    readonly listShared: () => Effect.Effect<
        AttentionRow[],
        StorageFailure,
        DatabasePort
    >
    /** One person's override rows (state + the snapshot they copied). */
    readonly listUserRows: (
        userId: string
    ) => Effect.Effect<AttentionRow[], StorageFailure, DatabasePort>
    readonly findShared: (
        fingerprint: string
    ) => Effect.Effect<AttentionRow | null, StorageFailure, DatabasePort>
    /** One person's own row for a fingerprint, or null (personal items). */
    readonly findOwnRow: (
        userId: string,
        fingerprint: string
    ) => Effect.Effect<AttentionRow | null, StorageFailure, DatabasePort>
    /**
     * Assign (or, with null, unassign) a row. The SHARED row wins when one
     * exists (open or resolved); otherwise the caller's personal row.
     */
    readonly assignOwner: (
        userId: string,
        fingerprint: string,
        ownerUserId: string | null
    ) => Effect.Effect<AttentionAssignTarget, StorageFailure, DatabasePort>
    /**
     * Snooze with who/why: update the caller's personal row when one exists,
     * else copy the shared row into a new personal override. Answers which
     * row it landed on, or 'missing' when neither exists.
     */
    readonly setSnooze: (
        userId: string,
        fingerprint: string,
        snooze: {
            readonly until: string
            readonly byUserId: string
            readonly reason: string
        }
    ) => Effect.Effect<AttentionAssignTarget, StorageFailure, DatabasePort>
    /** Insert/refresh shared conditions; answers how many rows were written. */
    readonly upsertShared: (
        rows: readonly AttentionSharedWrite[],
        options: { readonly reopen: boolean }
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    /** Upsert override rows applying only `patch`'s state columns on conflict. */
    readonly upsertUserRows: (
        rows: readonly AttentionUserWrite[],
        patch: AttentionUserPatch
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Clear the quiet fields of one person's row; absent is a no-op. */
    readonly updateUserState: (
        userId: string,
        fingerprint: string,
        patch: AttentionUserPatch
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Resolve shared rows of the synced families that the source no longer reports. */
    readonly resolveAbsent: (
        fingerprints: readonly string[],
        sourceTypes: readonly AttentionItemSourceType[],
        at: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    /** Resolve every open shared row of one source identity (an event recovery). */
    readonly resolveSource: (
        sourceType: AttentionItemSourceType,
        sourceId: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    /** Open/overdue campaigns that still have undecided grants. */
    readonly listAccessReviewSignals: (
        _now: Date
    ) => Effect.Effect<AccessReviewSignal[], StorageFailure, DatabasePort>
    /** Failed attempts inside the window, newest first. */
    readonly listFailedDeliveries: (
        since: Date
    ) => Effect.Effect<FailedDeliveryRow[], StorageFailure, DatabasePort>
}

export class AttentionItemRepository extends Context.Service<
    AttentionItemRepository,
    AttentionItemRepositoryShape
>()('bff/AttentionItemRepository') {
    static readonly live = class AttentionItemRepositoryImpl implements AttentionItemRepositoryShape {
        listShared(): ReturnType<AttentionItemRepositoryShape['listShared']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    (
                        await db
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
                    ).map(toAttentionRow)
                )
            })
        }

        listUserRows(
            userId: string
        ): ReturnType<AttentionItemRepositoryShape['listUserRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    (
                        await db
                            .select()
                            .from(attentionItems)
                            .where(eq(attentionItems.userId, userId))
                            .orderBy(desc(attentionItems.lastSeenAt))
                            .limit(ROW_CAP)
                    ).map(toAttentionRow)
                )
            })
        }

        findShared(
            fingerprint: string
        ): ReturnType<AttentionItemRepositoryShape['findShared']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(attentionItems)
                        .where(
                            and(
                                isNull(attentionItems.userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toAttentionRow(row)
                })
            })
        }

        findOwnRow(
            userId: string,
            fingerprint: string
        ): ReturnType<AttentionItemRepositoryShape['findOwnRow']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(attentionItems)
                        .where(
                            and(
                                eq(attentionItems.userId, userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toAttentionRow(row)
                })
            })
        }

        assignOwner(
            userId: string,
            fingerprint: string,
            ownerUserId: string | null
        ): ReturnType<AttentionItemRepositoryShape['assignOwner']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const shared = await db
                        .update(attentionItems)
                        .set({ ownerUserId, updatedAt: new Date() })
                        .where(
                            and(
                                isNull(attentionItems.userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .returning({ id: attentionItems.id })
                    if (shared.length > 0) return 'shared' as const

                    const own = await db
                        .update(attentionItems)
                        .set({ ownerUserId, updatedAt: new Date() })
                        .where(
                            and(
                                eq(attentionItems.userId, userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .returning({ id: attentionItems.id })
                    return own.length > 0
                        ? ('personal' as const)
                        : ('missing' as const)
                })
            })
        }

        setSnooze(
            userId: string,
            fingerprint: string,
            snooze: {
                readonly until: string
                readonly byUserId: string
                readonly reason: string
            }
        ): ReturnType<AttentionItemRepositoryShape['setSnooze']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [ownRow] = await db
                        .select()
                        .from(attentionItems)
                        .where(
                            and(
                                eq(attentionItems.userId, userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .limit(1)
                    if (ownRow !== undefined) {
                        await db
                            .update(attentionItems)
                            .set({
                                snoozedUntil: new Date(snooze.until),
                                snoozedByUserId: snooze.byUserId,
                                snoozeReason: snooze.reason,
                                updatedAt: new Date(),
                            })
                            .where(eq(attentionItems.id, ownRow.id))
                        return 'personal' as const
                    }

                    const [sharedRow] = await db
                        .select()
                        .from(attentionItems)
                        .where(
                            and(
                                isNull(attentionItems.userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                        .limit(1)
                    if (sharedRow === undefined) return 'missing' as const

                    const shared = toAttentionRow(sharedRow)
                    await db
                        .insert(attentionItems)
                        .values(
                            toUserInsert({
                                userId,
                                conditionId: shared.conditionId,
                                fingerprint: shared.fingerprint,
                                kind: shared.kind,
                                sourceType: shared.sourceType,
                                sourceId: shared.sourceId,
                                projectId: shared.projectId,
                                serviceId: shared.serviceId,
                                severity: shared.severity,
                                title: shared.title,
                                detail: shared.detail,
                                href: shared.href,
                                ownerCapability: shared.ownerCapability,
                                ownerUserId: shared.ownerUserId,
                                firstSeenAt: shared.firstSeenAt,
                                lastSeenAt: shared.lastSeenAt,
                                resolvedAt: shared.resolvedAt,
                                seenAt: shared.seenAt,
                                snoozedUntil: snooze.until,
                                snoozedByUserId: snooze.byUserId,
                                snoozeReason: snooze.reason,
                                dismissedAt: null,
                            })
                        )
                        .onConflictDoUpdate({
                            target: [
                                attentionItems.userId,
                                attentionItems.fingerprint,
                            ],
                            targetWhere: sql`${attentionItems.userId} is not null`,
                            set: {
                                snoozedUntil: sql`excluded."snoozed_until"`,
                                snoozedByUserId: sql`excluded."snoozed_by_user_id"`,
                                snoozeReason: sql`excluded."snooze_reason"`,
                                updatedAt: new Date(),
                            },
                        })
                    return 'shared' as const
                })
            })
        }

        upsertShared(
            rows: readonly AttentionSharedWrite[],
            options: { readonly reopen: boolean }
        ): ReturnType<AttentionItemRepositoryShape['upsertShared']> {
            if (rows.length === 0) return Effect.succeed(0)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const written = await db
                        .insert(attentionItems)
                        .values(rows.map(toSharedInsert))
                        .onConflictDoUpdate({
                            target: attentionItems.fingerprint,
                            targetWhere: sql`${attentionItems.userId} is null`,
                            set: {
                                ...REFRESHED_COLUMNS,
                                // The age survives every later observation.
                                firstSeenAt: sql`${attentionItems.firstSeenAt}`,
                                // The assignment survives every sync rewrite.
                                ownerUserId: sql`${attentionItems.ownerUserId}`,
                                lastSeenAt: sql`greatest(${attentionItems.lastSeenAt}, excluded."last_seen_at")`,
                                resolvedAt: options.reopen
                                    ? sql`null`
                                    : sql`${attentionItems.resolvedAt}`,
                                updatedAt: new Date(),
                            },
                        })
                        .returning({ id: attentionItems.id })
                    return written.length
                })
            })
        }

        upsertUserRows(
            rows: readonly AttentionUserWrite[],
            patch: AttentionUserPatch
        ): ReturnType<AttentionItemRepositoryShape['upsertUserRows']> {
            if (rows.length === 0) return Effect.void
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .insert(attentionItems)
                        .values(rows.map(toUserInsert))
                        .onConflictDoUpdate({
                            target: [
                                attentionItems.userId,
                                attentionItems.fingerprint,
                            ],
                            targetWhere: sql`${attentionItems.userId} is not null`,
                            set: {
                                ...REFRESHED_COLUMNS,
                                // Only the state column this write owns moves; a
                                // mark-seen must not clear a dismissal.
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
                                ...(patch.ownerUserId === undefined
                                    ? {}
                                    : {
                                          ownerUserId: sql`excluded."owner_user_id"`,
                                      }),
                                ...(patch.snoozedByUserId === undefined
                                    ? {}
                                    : {
                                          snoozedByUserId: sql`excluded."snoozed_by_user_id"`,
                                      }),
                                ...(patch.snoozeReason === undefined
                                    ? {}
                                    : {
                                          snoozeReason: sql`excluded."snooze_reason"`,
                                      }),
                                updatedAt: new Date(),
                            },
                        })
                })
            })
        }

        updateUserState(
            userId: string,
            fingerprint: string,
            patch: AttentionUserPatch
        ): ReturnType<AttentionItemRepositoryShape['updateUserState']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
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
                            ...(patch.ownerUserId === undefined
                                ? {}
                                : { ownerUserId: patch.ownerUserId }),
                            ...(patch.snoozedByUserId === undefined
                                ? {}
                                : { snoozedByUserId: patch.snoozedByUserId }),
                            ...(patch.snoozeReason === undefined
                                ? {}
                                : { snoozeReason: patch.snoozeReason }),
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(attentionItems.userId, userId),
                                eq(attentionItems.fingerprint, fingerprint)
                            )
                        )
                })
            })
        }

        resolveAbsent(
            fingerprints: readonly string[],
            sourceTypes: readonly AttentionItemSourceType[],
            at: Date
        ): ReturnType<AttentionItemRepositoryShape['resolveAbsent']> {
            if (sourceTypes.length === 0) return Effect.succeed(0)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const written = await db
                        .update(attentionItems)
                        .set({ resolvedAt: at, updatedAt: at })
                        .where(
                            and(
                                isNull(attentionItems.userId),
                                isNull(attentionItems.resolvedAt),
                                inArray(attentionItems.sourceType, [
                                    ...sourceTypes,
                                ]),
                                fingerprints.length === 0
                                    ? undefined
                                    : notInArray(attentionItems.fingerprint, [
                                          ...fingerprints,
                                      ])
                            )
                        )
                        .returning({ id: attentionItems.id })
                    return written.length
                })
            })
        }

        resolveSource(
            sourceType: AttentionItemSourceType,
            sourceId: string,
            at: Date
        ): ReturnType<AttentionItemRepositoryShape['resolveSource']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const written = await db
                        .update(attentionItems)
                        .set({ resolvedAt: at, updatedAt: at })
                        .where(
                            and(
                                isNull(attentionItems.userId),
                                isNull(attentionItems.resolvedAt),
                                eq(attentionItems.sourceType, sourceType),
                                eq(attentionItems.sourceId, sourceId),
                                // A recovery only closes what existed when it
                                // happened: an older, redelivered recovery must not
                                // resolve a failure that came after it.
                                lte(attentionItems.firstSeenAt, at)
                            )
                        )
                        .returning({ id: attentionItems.id })
                    return written.length
                })
            })
        }

        /**
         * ── WHY `_now` IS UNUSED ───────────────────────────────────────────────
         * The query deliberately returns every active campaign that still has an
         * undecided grant, including one due next month: open work is open before
         * its deadline. The merge uses `now` to decide whether the row is overdue
         * (blocking) or merely open (action), so the clock belongs there, not in
         * this read.
         */
        listAccessReviewSignals(
            _now: Date
        ): ReturnType<AttentionItemRepositoryShape['listAccessReviewSignals']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const campaigns = await db
                        .select({
                            id: accessReviewCampaign.id,
                            name: accessReviewCampaign.name,
                            dueAt: accessReviewCampaign.dueAt,
                        })
                        .from(accessReviewCampaign)
                        .where(eq(accessReviewCampaign.status, 'active'))
                        .orderBy(accessReviewCampaign.dueAt)
                        .limit(CAMPAIGN_CAP)
                    if (campaigns.length === 0) return []

                    const counts = await db
                        .select({
                            campaignId: accessReviewItem.campaignId,
                            total: sql<number>`count(*)::int`,
                            pending: sql<number>`count(*) filter (where ${accessReviewItem.decision} is null)::int`,
                        })
                        .from(accessReviewItem)
                        .where(
                            inArray(
                                accessReviewItem.campaignId,
                                campaigns.map((campaign) => campaign.id)
                            )
                        )
                        .groupBy(accessReviewItem.campaignId)

                    const byCampaign = new Map(
                        counts.map((row) => [row.campaignId, row])
                    )
                    return campaigns.flatMap((campaign) => {
                        const count = byCampaign.get(campaign.id)
                        const pending = count?.pending ?? 0
                        if (pending === 0) return []
                        return [
                            {
                                campaignId: campaign.id,
                                name: campaign.name,
                                dueAt: iso(campaign.dueAt),
                                pending,
                                total: count?.total ?? pending,
                            },
                        ]
                    })
                })
            })
        }

        listFailedDeliveries(
            since: Date
        ): ReturnType<AttentionItemRepositoryShape['listFailedDeliveries']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select({
                            id: notificationDeliveries.id,
                            channelId: notificationDeliveries.channelId,
                            channelName: notificationChannels.name,
                            resourceKey: notificationIncidents.resourceKey,
                            error: notificationDeliveries.error,
                            statusCode: notificationDeliveries.statusCode,
                            createdAt: notificationDeliveries.createdAt,
                        })
                        .from(notificationDeliveries)
                        .leftJoin(
                            notificationChannels,
                            eq(
                                notificationChannels.id,
                                notificationDeliveries.channelId
                            )
                        )
                        .leftJoin(
                            notificationIncidents,
                            eq(
                                notificationIncidents.id,
                                notificationDeliveries.incidentId
                            )
                        )
                        .where(
                            and(
                                eq(notificationDeliveries.status, 'failed'),
                                gte(notificationDeliveries.createdAt, since)
                            )
                        )
                        .orderBy(desc(notificationDeliveries.createdAt))
                        .limit(FAILED_DELIVERY_CAP)
                    return rows.map((row) => ({
                        id: row.id,
                        channelId: row.channelId,
                        channelName: row.channelName ?? null,
                        resourceKey: row.resourceKey ?? null,
                        error: row.error,
                        statusCode: row.statusCode,
                        createdAt: row.createdAt.toISOString(),
                    }))
                })
            })
        }
    }
}
