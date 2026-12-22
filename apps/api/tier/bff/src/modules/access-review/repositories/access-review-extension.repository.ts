import { and, asc, eq, getTableColumns, isNull, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    accessReviewCampaign,
    accessReviewReminder,
    type AccessReviewCampaignRow,
    type AccessReviewReminderRow,
} from '@deployer/schema/global/identity/access-review'
import {
    accessReviewReminderSettings,
    accessReviewReminderState,
    accessReviewReviewerAssignments,
    type AccessReviewReminderSettingsRow,
    type AccessReviewReminderStateRow,
    type AccessReviewReviewerAssignmentRow,
} from '@deployer/schema/global/identity/access-review-extension'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type ReminderSettingsUpsert = {
    readonly organizationId: string
    readonly enabled: boolean
    readonly cadenceHours: number
    readonly maxRemindersPerCampaign: number
    readonly updatedBy: string
    readonly now: Date
}

export type ReminderCandidate = {
    readonly campaign: AccessReviewCampaignRow
    readonly settings: AccessReviewReminderSettingsRow
}

export type NewReviewerAssignment = {
    readonly campaignId: string
    readonly organizationId: string
    readonly reviewerUserId: string
    readonly tokenHash: string
    readonly expiresAt: Date
    readonly createdBy: string
}

export type ClaimReminderLeaseInput = {
    readonly campaignId: string
    readonly organizationId: string
    readonly leaseOwner: string
    readonly now: Date
    readonly leaseExpiresAt: Date
}

export type RecordReminderAttemptInput = {
    readonly campaignId: string
    readonly organizationId: string
    readonly leaseOwner: string
    readonly now: Date
    readonly status: 'sent' | 'refused'
    readonly dependency: string | null
    readonly reason: string
    readonly requestedBy: string
}

export type ReminderAttemptRecorded = {
    readonly reminder: AccessReviewReminderRow
    readonly state: AccessReviewReminderStateRow | null
}

export type ManualReminderStateInput = {
    readonly campaignId: string
    readonly organizationId: string
    readonly now: Date
    readonly status: 'sent' | 'refused'
    readonly dependency: string | null
}

/**
 * Persistence port for the H10 F2 extension tables.
 *
 * The scheduler's lease claim runs in one transaction with a row lock so two
 * replicas cannot both claim the same campaign; `recordReminderAttempt` writes
 * the refusal/sent ledger row and the dedupe state together.
 */
export type AccessReviewExtensionRepositoryShape = {
    readonly findReminderSettings: (
        organizationId: string
    ) => Effect.Effect<
        AccessReviewReminderSettingsRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertReminderSettings: (
        input: ReminderSettingsUpsert
    ) => Effect.Effect<
        AccessReviewReminderSettingsRow,
        StorageFailure,
        DatabasePort
    >
    readonly listDueReminderCandidates: (input: {
        readonly now: Date
        readonly limit: number
    }) => Effect.Effect<
        readonly ReminderCandidate[],
        StorageFailure,
        DatabasePort
    >
    readonly claimReminderLease: (
        input: ClaimReminderLeaseInput
    ) => Effect.Effect<
        AccessReviewReminderStateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordReminderAttempt: (
        input: RecordReminderAttemptInput
    ) => Effect.Effect<ReminderAttemptRecorded, StorageFailure, DatabasePort>
    readonly touchManualReminderState: (
        input: ManualReminderStateInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly insertAssignment: (
        input: NewReviewerAssignment
    ) => Effect.Effect<
        AccessReviewReviewerAssignmentRow,
        StorageFailure,
        DatabasePort
    >
    readonly findAssignmentById: (
        id: string
    ) => Effect.Effect<
        AccessReviewReviewerAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findAssignmentByTokenHash: (
        tokenHash: string
    ) => Effect.Effect<
        AccessReviewReviewerAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listAssignments: (
        campaignId: string
    ) => Effect.Effect<
        readonly AccessReviewReviewerAssignmentRow[],
        StorageFailure,
        DatabasePort
    >
    readonly revokeAssignment: (input: {
        readonly id: string
        readonly revokedAt: Date
        readonly revokedBy: string
    }) => Effect.Effect<
        AccessReviewReviewerAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
}

const findReminderSettings: AccessReviewExtensionRepositoryShape['findReminderSettings'] =
    (organizationId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(accessReviewReminderSettings)
                    .where(
                        eq(
                            accessReviewReminderSettings.organizationId,
                            organizationId
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })

const upsertReminderSettings: AccessReviewExtensionRepositoryShape['upsertReminderSettings'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .insert(accessReviewReminderSettings)
                    .values({
                        organizationId: input.organizationId,
                        enabled: input.enabled,
                        cadenceHours: input.cadenceHours,
                        maxRemindersPerCampaign: input.maxRemindersPerCampaign,
                        updatedBy: input.updatedBy,
                        createdAt: input.now,
                        updatedAt: input.now,
                    })
                    .onConflictDoUpdate({
                        target: accessReviewReminderSettings.organizationId,
                        set: {
                            enabled: input.enabled,
                            cadenceHours: input.cadenceHours,
                            maxRemindersPerCampaign:
                                input.maxRemindersPerCampaign,
                            updatedBy: input.updatedBy,
                            updatedAt: input.now,
                        },
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error(
                        'upsert access review reminder settings returned no row'
                    )
                }
                return row
            })
        })

const listDueReminderCandidates: AccessReviewExtensionRepositoryShape['listDueReminderCandidates'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        campaign: getTableColumns(accessReviewCampaign),
                        settings: getTableColumns(accessReviewReminderSettings),
                    })
                    .from(accessReviewCampaign)
                    .innerJoin(
                        accessReviewReminderSettings,
                        eq(
                            accessReviewReminderSettings.organizationId,
                            accessReviewCampaign.organizationId
                        )
                    )
                    .leftJoin(
                        accessReviewReminderState,
                        eq(
                            accessReviewReminderState.campaignId,
                            accessReviewCampaign.id
                        )
                    )
                    .where(
                        and(
                            eq(accessReviewCampaign.status, 'active'),
                            eq(accessReviewReminderSettings.enabled, true),
                            or(
                                isNull(accessReviewReminderState.campaignId),
                                and(
                                    sql`${accessReviewReminderState.sentCount} < ${accessReviewReminderSettings.maxRemindersPerCampaign}`,
                                    or(
                                        isNull(
                                            accessReviewReminderState.lastAttemptAt
                                        ),
                                        sql`${accessReviewReminderState.lastAttemptAt} <= ${input.now}::timestamptz - (${accessReviewReminderSettings.cadenceHours} * interval '1 hour')`
                                    ),
                                    or(
                                        isNull(
                                            accessReviewReminderState.leaseOwner
                                        ),
                                        isNull(
                                            accessReviewReminderState.leaseExpiresAt
                                        ),
                                        sql`${accessReviewReminderState.leaseExpiresAt} <= ${input.now}::timestamptz`
                                    )
                                )
                            )
                        )
                    )
                    .orderBy(
                        asc(accessReviewCampaign.dueAt),
                        asc(accessReviewCampaign.createdAt),
                        asc(accessReviewCampaign.id)
                    )
                    .limit(input.limit)
                return rows
            })
        })

const claimReminderLease: AccessReviewExtensionRepositoryShape['claimReminderLease'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                return await db.transaction(async (tx) => {
                    const [fresh] = await tx
                        .select({
                            status: accessReviewCampaign.status,
                            enabled: accessReviewReminderSettings.enabled,
                            cadenceHours:
                                accessReviewReminderSettings.cadenceHours,
                            maxRemindersPerCampaign:
                                accessReviewReminderSettings.maxRemindersPerCampaign,
                        })
                        .from(accessReviewCampaign)
                        .innerJoin(
                            accessReviewReminderSettings,
                            eq(
                                accessReviewReminderSettings.organizationId,
                                accessReviewCampaign.organizationId
                            )
                        )
                        .where(
                            and(
                                eq(accessReviewCampaign.id, input.campaignId),
                                eq(
                                    accessReviewCampaign.organizationId,
                                    input.organizationId
                                )
                            )
                        )
                        .limit(1)
                    if (fresh?.status !== 'active' || !fresh.enabled) {
                        return null
                    }
                    await tx
                        .insert(accessReviewReminderState)
                        .values({
                            campaignId: input.campaignId,
                            organizationId: input.organizationId,
                            updatedAt: input.now,
                        })
                        .onConflictDoNothing({
                            target: accessReviewReminderState.campaignId,
                        })
                    const [state] = await tx
                        .select()
                        .from(accessReviewReminderState)
                        .where(
                            eq(
                                accessReviewReminderState.campaignId,
                                input.campaignId
                            )
                        )
                        .for('update')
                    if (state === undefined) return null
                    if (
                        state.leaseOwner !== null &&
                        state.leaseExpiresAt !== null &&
                        state.leaseExpiresAt.getTime() > input.now.getTime()
                    ) {
                        return null
                    }
                    if (state.sentCount >= fresh.maxRemindersPerCampaign) {
                        return null
                    }
                    if (state.lastAttemptAt !== null) {
                        const cutoff =
                            input.now.getTime() -
                            fresh.cadenceHours * 60 * 60 * 1000
                        if (state.lastAttemptAt.getTime() > cutoff) {
                            return null
                        }
                    }
                    const [updated] = await tx
                        .update(accessReviewReminderState)
                        .set({
                            leaseOwner: input.leaseOwner,
                            leaseExpiresAt: input.leaseExpiresAt,
                            updatedAt: input.now,
                        })
                        .where(
                            eq(
                                accessReviewReminderState.campaignId,
                                input.campaignId
                            )
                        )
                        .returning()
                    return updated ?? null
                })
            })
        })

const recordReminderAttempt: AccessReviewExtensionRepositoryShape['recordReminderAttempt'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                return await db.transaction(async (tx) => {
                    const [reminder] = await tx
                        .insert(accessReviewReminder)
                        .values({
                            campaignId: input.campaignId,
                            requestedBy: input.requestedBy,
                            status: input.status,
                            dependency: input.dependency,
                            reason: input.reason,
                            createdAt: input.now,
                        })
                        .returning()
                    if (reminder === undefined) {
                        throw new Error(
                            'insert access review reminder returned no row'
                        )
                    }
                    const [state] = await tx
                        .update(accessReviewReminderState)
                        .set({
                            lastAttemptAt: input.now,
                            ...(input.status === 'sent'
                                ? { lastSentAt: input.now }
                                : {}),
                            lastStatus: input.status,
                            lastDependency: input.dependency,
                            attemptCount: sql`${accessReviewReminderState.attemptCount} + 1`,
                            ...(input.status === 'sent'
                                ? {
                                      sentCount: sql`${accessReviewReminderState.sentCount} + 1`,
                                  }
                                : {}),
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    accessReviewReminderState.campaignId,
                                    input.campaignId
                                ),
                                eq(
                                    accessReviewReminderState.leaseOwner,
                                    input.leaseOwner
                                )
                            )
                        )
                        .returning()
                    return {
                        reminder,
                        state: state ?? null,
                    }
                })
            })
        })

const touchManualReminderState: AccessReviewExtensionRepositoryShape['touchManualReminderState'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, async (db) => {
                await db
                    .insert(accessReviewReminderState)
                    .values({
                        campaignId: input.campaignId,
                        organizationId: input.organizationId,
                        lastAttemptAt: input.now,
                        lastSentAt: input.status === 'sent' ? input.now : null,
                        lastStatus: input.status,
                        lastDependency: input.dependency,
                        attemptCount: 1,
                        sentCount: input.status === 'sent' ? 1 : 0,
                        updatedAt: input.now,
                    })
                    .onConflictDoUpdate({
                        target: accessReviewReminderState.campaignId,
                        set: {
                            lastAttemptAt: input.now,
                            ...(input.status === 'sent'
                                ? { lastSentAt: input.now }
                                : {}),
                            lastStatus: input.status,
                            lastDependency: input.dependency,
                            attemptCount: sql`${accessReviewReminderState.attemptCount} + 1`,
                            ...(input.status === 'sent'
                                ? {
                                      sentCount: sql`${accessReviewReminderState.sentCount} + 1`,
                                  }
                                : {}),
                            updatedAt: input.now,
                        },
                    })
            })
        })

const insertAssignment: AccessReviewExtensionRepositoryShape['insertAssignment'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .insert(accessReviewReviewerAssignments)
                    .values({
                        campaignId: input.campaignId,
                        organizationId: input.organizationId,
                        reviewerUserId: input.reviewerUserId,
                        tokenHash: input.tokenHash,
                        expiresAt: input.expiresAt,
                        createdBy: input.createdBy,
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error(
                        'insert access review reviewer assignment returned no row'
                    )
                }
                return row
            })
        })

const findAssignmentById: AccessReviewExtensionRepositoryShape['findAssignmentById'] =
    (id) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(accessReviewReviewerAssignments)
                    .where(eq(accessReviewReviewerAssignments.id, id))
                    .limit(1)
                return row ?? null
            })
        })

const findAssignmentByTokenHash: AccessReviewExtensionRepositoryShape['findAssignmentByTokenHash'] =
    (tokenHash) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(accessReviewReviewerAssignments)
                    .where(
                        eq(accessReviewReviewerAssignments.tokenHash, tokenHash)
                    )
                    .limit(1)
                return row ?? null
            })
        })

const listAssignments: AccessReviewExtensionRepositoryShape['listAssignments'] =
    (campaignId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) =>
                db
                    .select()
                    .from(accessReviewReviewerAssignments)
                    .where(
                        eq(
                            accessReviewReviewerAssignments.campaignId,
                            campaignId
                        )
                    )
                    .orderBy(
                        asc(accessReviewReviewerAssignments.createdAt),
                        asc(accessReviewReviewerAssignments.id)
                    )
            )
        })

const revokeAssignment: AccessReviewExtensionRepositoryShape['revokeAssignment'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .update(accessReviewReviewerAssignments)
                    .set({
                        revokedAt: input.revokedAt,
                        revokedBy: input.revokedBy,
                    })
                    .where(
                        and(
                            eq(accessReviewReviewerAssignments.id, input.id),
                            isNull(accessReviewReviewerAssignments.revokedAt)
                        )
                    )
                    .returning()
                return row ?? null
            })
        })

export class AccessReviewExtensionRepository extends Context.Service<
    AccessReviewExtensionRepository,
    AccessReviewExtensionRepositoryShape
>()('bff/AccessReviewExtensionRepository') {
    static readonly live = class AccessReviewExtensionRepositoryImpl implements AccessReviewExtensionRepositoryShape {
        findReminderSettings = findReminderSettings
        upsertReminderSettings = upsertReminderSettings
        listDueReminderCandidates = listDueReminderCandidates
        claimReminderLease = claimReminderLease
        recordReminderAttempt = recordReminderAttempt
        touchManualReminderState = touchManualReminderState
        insertAssignment = insertAssignment
        findAssignmentById = findAssignmentById
        findAssignmentByTokenHash = findAssignmentByTokenHash
        listAssignments = listAssignments
        revokeAssignment = revokeAssignment
    }
}
