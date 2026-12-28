import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNotNull,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityAccessReviewCampaignInsertInput,
    IdentityAccessReviewCampaignPage,
    IdentityAccessReviewCampaignRow,
    IdentityAccessReviewCampaignUpdateInput,
    IdentityAccessReviewEventInsertInput,
    IdentityAccessReviewItemAppliedInput,
    IdentityAccessReviewItemDecisionInput,
    IdentityAccessReviewItemFailedInput,
    IdentityAccessReviewItemFactsRow,
    IdentityAccessReviewItemInsertInput,
    IdentityAccessReviewItemRow,
    IdentityAccessReviewListFilter,
    IdentityAccessReviewSignal,
    IdentityAccessReviewSubjectRow,
    IdentityAccessReviewSummary,
} from '@deployer/identity-contracts'
import {
    accessReviewCampaign,
    accessReviewEvent,
    accessReviewItem,
} from '@deployer/schema/global/identity/access-review'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const toCampaignRow = (
    row: typeof accessReviewCampaign.$inferSelect
): IdentityAccessReviewCampaignRow => ({
    ...row,
    reviewerUserIds: [...row.reviewerUserIds],
})

const toItemRow = (
    row: typeof accessReviewItem.$inferSelect
): IdentityAccessReviewItemRow => row

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const CAMPAIGN_CAP = 500

export type AccessReviewRepositoryShape = {
    readonly insertCampaign: (
        row: IdentityAccessReviewCampaignInsertInput
    ) => Effect.Effect<
        IdentityAccessReviewCampaignRow,
        StorageFailure,
        DatabasePort
    >
    readonly findCampaign: (
        id: string
    ) => Effect.Effect<
        IdentityAccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findCampaignByPrevious: (
        previousCampaignId: string
    ) => Effect.Effect<
        IdentityAccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listCampaigns: (
        filter: IdentityAccessReviewListFilter
    ) => Effect.Effect<
        IdentityAccessReviewCampaignPage,
        StorageFailure,
        DatabasePort
    >
    readonly updateCampaign: (
        input: IdentityAccessReviewCampaignUpdateInput
    ) => Effect.Effect<
        IdentityAccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertItems: (
        campaignId: string,
        rows: readonly IdentityAccessReviewItemInsertInput[]
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly findItems: (
        campaignId: string
    ) => Effect.Effect<
        readonly IdentityAccessReviewItemRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findItem: (
        campaignId: string,
        itemId: string
    ) => Effect.Effect<
        IdentityAccessReviewItemRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly setDecision: (
        input: IdentityAccessReviewItemDecisionInput
    ) => Effect.Effect<
        IdentityAccessReviewItemRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly markApplied: (
        input: IdentityAccessReviewItemAppliedInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markFailed: (
        input: IdentityAccessReviewItemFailedInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly itemFactsFor: (
        campaignIds: readonly string[]
    ) => Effect.Effect<
        readonly IdentityAccessReviewItemFactsRow[],
        StorageFailure,
        DatabasePort
    >
    readonly insertEvent: (
        event: IdentityAccessReviewEventInsertInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listAccessReviewSignals: () => Effect.Effect<
        { readonly signals: IdentityAccessReviewSignal[] },
        StorageFailure,
        DatabasePort
    >
    readonly accessReviewSummary: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        IdentityAccessReviewSummary,
        StorageFailure,
        DatabasePort
    >
    readonly readSubjectRows: (input: {
        readonly userId: string
        readonly limit: number
    }) => Effect.Effect<
        { readonly rows: IdentityAccessReviewSubjectRow[] },
        StorageFailure,
        DatabasePort
    >
    readonly openReviewForSubject: (input: {
        readonly userId: string
    }) => Effect.Effect<
        { readonly open: boolean },
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the access-review campaign, item and event rows. */
export class AccessReviewRepository extends Context.Service<
    AccessReviewRepository,
    AccessReviewRepositoryShape
>()('identity/AccessReviewRepository') {
    static readonly live = class AccessReviewRepositoryImpl implements AccessReviewRepositoryShape {
        insertCampaign(
            row: IdentityAccessReviewCampaignInsertInput
        ): ReturnType<AccessReviewRepositoryShape['insertCampaign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [inserted] = yield* db
                            .insert(accessReviewCampaign)
                            .values({
                                organizationId: row.organizationId,
                                name: row.name,
                                scope: row.scope,
                                projectId: row.projectId,
                                status: row.status,
                                recurrence: row.recurrence,
                                dueAt: row.dueAt,
                                reviewerUserIds: [...row.reviewerUserIds],
                                createdBy: row.createdBy,
                                previousCampaignId: row.previousCampaignId,
                                nextDueAt: row.nextDueAt,
                            })
                            .returning()
                        if (inserted === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'insert access review campaign returned no row'
                                    ),
                                })
                            )
                        }
                        return toCampaignRow(inserted)
                    })
                )
            })
        }

        findCampaign(
            id: string
        ): ReturnType<AccessReviewRepositoryShape['findCampaign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(accessReviewCampaign)
                            .where(eq(accessReviewCampaign.id, id))
                            .limit(1)
                        return row === undefined ? null : toCampaignRow(row)
                    })
                )
            })
        }

        findCampaignByPrevious(
            previousCampaignId: string
        ): ReturnType<AccessReviewRepositoryShape['findCampaignByPrevious']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(accessReviewCampaign)
                            .where(
                                eq(
                                    accessReviewCampaign.previousCampaignId,
                                    previousCampaignId
                                )
                            )
                            .limit(1)
                        return row === undefined ? null : toCampaignRow(row)
                    })
                )
            })
        }

        listCampaigns(
            filter: IdentityAccessReviewListFilter
        ): ReturnType<AccessReviewRepositoryShape['listCampaigns']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = [
                            eq(
                                accessReviewCampaign.organizationId,
                                filter.organizationId
                            ),
                        ]
                        if (filter.status !== undefined) {
                            conditions.push(
                                eq(
                                    accessReviewCampaign.status,
                                    filter.status
                                )
                            )
                        }
                        if (filter.scope !== undefined) {
                            conditions.push(
                                eq(accessReviewCampaign.scope, filter.scope)
                            )
                        }
                        if (filter.beforeId !== undefined) {
                            const [cursor] = yield* db
                                .select({
                                    createdAt:
                                        accessReviewCampaign.createdAt,
                                    id: accessReviewCampaign.id,
                                })
                                .from(accessReviewCampaign)
                                .where(
                                    eq(
                                        accessReviewCampaign.id,
                                        filter.beforeId
                                    )
                                )
                                .limit(1)
                            if (cursor !== undefined) {
                                const cursorCondition = or(
                                    lt(
                                        accessReviewCampaign.createdAt,
                                        cursor.createdAt
                                    ),
                                    and(
                                        eq(
                                            accessReviewCampaign.createdAt,
                                            cursor.createdAt
                                        ),
                                        lt(
                                            accessReviewCampaign.id,
                                            cursor.id
                                        )
                                    )
                                )
                                if (cursorCondition !== undefined) {
                                    conditions.push(cursorCondition)
                                }
                            }
                        }
                        const rows = yield* db
                            .select()
                            .from(accessReviewCampaign)
                            .where(and(...conditions))
                            .orderBy(
                                desc(accessReviewCampaign.createdAt),
                                desc(accessReviewCampaign.id)
                            )
                            .limit(filter.limit + 1)
                        return {
                            rows: rows
                                .slice(0, filter.limit)
                                .map(toCampaignRow),
                            hasMore: rows.length > filter.limit,
                        }
                    })
                )
            })
        }

        updateCampaign(
            input: IdentityAccessReviewCampaignUpdateInput
        ): ReturnType<AccessReviewRepositoryShape['updateCampaign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const { patch } = input
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(accessReviewCampaign)
                            .set({
                                ...patch,
                                updatedAt: patch.updatedAt ?? new Date(),
                            })
                            .where(eq(accessReviewCampaign.id, input.id))
                            .returning()
                        return row === undefined
                            ? null
                            : toCampaignRow(row)
                    })
                )
            })
        }

        insertItems(
            campaignId: string,
            rows: readonly IdentityAccessReviewItemInsertInput[]
        ): ReturnType<AccessReviewRepositoryShape['insertItems']> {
            if (rows.length === 0) return Effect.succeed(0)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const inserted = yield* db
                            .insert(accessReviewItem)
                            .values(
                                rows.map((row) => ({
                                    campaignId,
                                    subjectUserId: row.subjectUserId,
                                    subjectLabel: row.subjectLabel,
                                    grantKind: row.grantKind,
                                    grantRef: { ...row.grantRef },
                                    grantSnapshot: { ...row.grantSnapshot },
                                    grantKey: row.grantKey,
                                }))
                            )
                            .onConflictDoNothing({
                                target: [
                                    accessReviewItem.campaignId,
                                    accessReviewItem.grantKey,
                                ],
                            })
                            .returning({ id: accessReviewItem.id })
                        return inserted.length
                    })
                )
            })
        }

        findItems(
            campaignId: string
        ): ReturnType<AccessReviewRepositoryShape['findItems']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(accessReviewItem)
                        .where(
                            eq(accessReviewItem.campaignId, campaignId)
                        )
                        .orderBy(
                            asc(accessReviewItem.subjectLabel),
                            asc(accessReviewItem.grantKey)
                        )
                        .pipe(Effect.map((rows) => rows.map(toItemRow)))
                )
            })
        }

        findItem(
            campaignId: string,
            itemId: string
        ): ReturnType<AccessReviewRepositoryShape['findItem']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(accessReviewItem)
                            .where(
                                and(
                                    eq(
                                        accessReviewItem.campaignId,
                                        campaignId
                                    ),
                                    eq(accessReviewItem.id, itemId)
                                )
                            )
                            .limit(1)
                        return row === undefined ? null : toItemRow(row)
                    })
                )
            })
        }

        setDecision(
            input: IdentityAccessReviewItemDecisionInput
        ): ReturnType<AccessReviewRepositoryShape['setDecision']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(accessReviewItem)
                            .set({
                                decision: input.decision,
                                decidedBy: input.decidedBy,
                                decidedAt: input.decidedAt,
                                note: input.note,
                            })
                            .where(
                                and(
                                    eq(
                                        accessReviewItem.campaignId,
                                        input.campaignId
                                    ),
                                    eq(accessReviewItem.id, input.itemId)
                                )
                            )
                            .returning()
                        return row === undefined ? null : toItemRow(row)
                    })
                )
            })
        }

        markApplied(
            input: IdentityAccessReviewItemAppliedInput
        ): ReturnType<AccessReviewRepositoryShape['markApplied']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(accessReviewItem)
                        .set({
                            appliedAt: input.appliedAt,
                            applyError: null,
                        })
                        .where(eq(accessReviewItem.id, input.itemId))
                        .pipe(Effect.asVoid)
                )
            })
        }

        markFailed(
            input: IdentityAccessReviewItemFailedInput
        ): ReturnType<AccessReviewRepositoryShape['markFailed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(accessReviewItem)
                        .set({
                            appliedAt: null,
                            applyError: input.error,
                        })
                        .where(eq(accessReviewItem.id, input.itemId))
                        .pipe(Effect.asVoid)
                )
            })
        }

        itemFactsFor(
            campaignIds: readonly string[]
        ): ReturnType<AccessReviewRepositoryShape['itemFactsFor']> {
            if (campaignIds.length === 0) return Effect.succeed([])
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select({
                            campaignId: accessReviewItem.campaignId,
                            decision: accessReviewItem.decision,
                            appliedAt: accessReviewItem.appliedAt,
                            applyError: accessReviewItem.applyError,
                        })
                        .from(accessReviewItem)
                        .where(
                            or(
                                ...campaignIds.map((campaignId) =>
                                    eq(
                                        accessReviewItem.campaignId,
                                        campaignId
                                    )
                                )
                            )
                        )
                )
            })
        }

        insertEvent(
            event: IdentityAccessReviewEventInsertInput
        ): ReturnType<AccessReviewRepositoryShape['insertEvent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(accessReviewEvent)
                        .values({
                            campaignId: event.campaignId,
                            itemId: event.itemId,
                            kind: event.kind,
                            actorUserId: event.actorUserId,
                            detail: { ...event.detail },
                        })
                        .pipe(Effect.asVoid)
                )
            })
        }

        listAccessReviewSignals(): ReturnType<
            AccessReviewRepositoryShape['listAccessReviewSignals']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const campaigns = yield* db
                            .select({
                                id: accessReviewCampaign.id,
                                name: accessReviewCampaign.name,
                                dueAt: accessReviewCampaign.dueAt,
                            })
                            .from(accessReviewCampaign)
                            .where(eq(accessReviewCampaign.status, 'active'))
                            .orderBy(accessReviewCampaign.dueAt)
                            .limit(CAMPAIGN_CAP)
                        if (campaigns.length === 0) return { signals: [] }

                        const counts = yield* db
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
                        return {
                            signals: campaigns.flatMap((campaign) => {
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
                            }),
                        }
                    })
                )
            })
        }

        accessReviewSummary(input: {
            readonly from: Date
            readonly to: Date
        }): ReturnType<AccessReviewRepositoryShape['accessReviewSummary']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const campaignsInPeriod = yield* db
                            .select({ value: count() })
                            .from(accessReviewCampaign)
                            .where(
                                and(
                                    gte(
                                        accessReviewCampaign.createdAt,
                                        input.from
                                    ),
                                    lte(
                                        accessReviewCampaign.createdAt,
                                        input.to
                                    )
                                )
                            )
                        const activeCampaigns = yield* db
                            .select({ value: count() })
                            .from(accessReviewCampaign)
                            .where(eq(accessReviewCampaign.status, 'active'))
                        const decided = yield* db
                            .select({
                                decision: accessReviewItem.decision,
                                value: count(),
                            })
                            .from(accessReviewItem)
                            .where(
                                and(
                                    isNotNull(accessReviewItem.decision),
                                    isNotNull(accessReviewItem.decidedAt),
                                    gte(
                                        accessReviewItem.decidedAt,
                                        input.from
                                    ),
                                    lte(
                                        accessReviewItem.decidedAt,
                                        input.to
                                    )
                                )
                            )
                            .groupBy(accessReviewItem.decision)
                        const outcomes: Record<string, number> = {}
                        let itemsDecided = 0
                        for (const row of decided) {
                            if (row.decision === null) continue
                            outcomes[row.decision] = row.value
                            itemsDecided += row.value
                        }
                        const applied = yield* db
                            .select({ value: count() })
                            .from(accessReviewItem)
                            .where(
                                and(
                                    eq(accessReviewItem.decision, 'revoke'),
                                    isNotNull(accessReviewItem.appliedAt),
                                    gte(
                                        accessReviewItem.appliedAt,
                                        input.from
                                    ),
                                    lte(
                                        accessReviewItem.appliedAt,
                                        input.to
                                    )
                                )
                            )
                        return {
                            campaignsInPeriod:
                                campaignsInPeriod[0]?.value ?? 0,
                            activeCampaigns: activeCampaigns[0]?.value ?? 0,
                            itemsDecided,
                            outcomes,
                            revocationsDecided: outcomes.revoke ?? 0,
                            revocationsApplied: applied[0]?.value ?? 0,
                        }
                    })
                )
            })
        }

        readSubjectRows(input: {
            readonly userId: string
            readonly limit: number
        }): ReturnType<AccessReviewRepositoryShape['readSubjectRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: accessReviewItem.id,
                                campaignId: accessReviewItem.campaignId,
                                campaignName: accessReviewCampaign.name,
                                campaignStatus: accessReviewCampaign.status,
                                subjectLabel: accessReviewItem.subjectLabel,
                                grantKind: accessReviewItem.grantKind,
                                grantRef: accessReviewItem.grantRef,
                                grantSnapshot: accessReviewItem.grantSnapshot,
                                decision: accessReviewItem.decision,
                                decidedBy: accessReviewItem.decidedBy,
                                decidedAt: accessReviewItem.decidedAt,
                                note: accessReviewItem.note,
                                appliedAt: accessReviewItem.appliedAt,
                                applyError: accessReviewItem.applyError,
                                createdAt: accessReviewItem.createdAt,
                            })
                            .from(accessReviewItem)
                            .innerJoin(
                                accessReviewCampaign,
                                eq(
                                    accessReviewCampaign.id,
                                    accessReviewItem.campaignId
                                )
                            )
                            .where(
                                eq(
                                    accessReviewItem.subjectUserId,
                                    input.userId
                                )
                            )
                            .orderBy(desc(accessReviewItem.createdAt))
                            .limit(input.limit)
                        return {
                            rows: rows.map((row) => ({
                                ...row,
                                decidedAt: iso(row.decidedAt),
                                appliedAt: iso(row.appliedAt),
                                createdAt: row.createdAt.toISOString(),
                            })),
                        }
                    })
                )
            })
        }

        openReviewForSubject(input: {
            readonly userId: string
        }): ReturnType<AccessReviewRepositoryShape['openReviewForSubject']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: accessReviewItem.id })
                            .from(accessReviewItem)
                            .innerJoin(
                                accessReviewCampaign,
                                eq(
                                    accessReviewCampaign.id,
                                    accessReviewItem.campaignId
                                )
                            )
                            .where(
                                and(
                                    eq(
                                        accessReviewItem.subjectUserId,
                                        input.userId
                                    ),
                                    inArray(accessReviewCampaign.status, [
                                        'draft',
                                        'active',
                                    ])
                                )
                            )
                            .limit(1)
                        return { open: rows.length > 0 }
                    })
                )
            })
        }
    }
}
