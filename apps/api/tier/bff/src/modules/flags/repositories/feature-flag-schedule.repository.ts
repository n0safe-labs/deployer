import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { FeatureFlagScheduleFailureCode } from '@deployer/bff-contracts/modules/flags'
import { user } from '@deployer/schema/global/identity/auth'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import {
    featureFlagApprovalDelegations,
    featureFlagChangeApprovals,
    featureFlagEvents,
    featureFlagSchedules,
    featureFlags,
    type FeatureFlagApprovalDelegationRow,
    type FeatureFlagScheduleRow,
} from '@deployer/schema/global/platform/feature-flag'
import type {
    GlobalDatabase,
    GlobalTransaction,
} from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    eventActionFor,
    hasDirectApprovalAuthority,
    mergeScheduledPatch,
    toFeatureFlagSnapshot,
    type FeatureFlagApprovalAuthority,
    type FeatureFlagApprovalDelegationRecord,
    type FeatureFlagDelegationCreateRecordInput,
    type FeatureFlagDueOutcome,
    type FeatureFlagRecord,
    type FeatureFlagScheduleCancelOutcome,
    type FeatureFlagScheduleCreateRecordInput,
    type FeatureFlagScheduleDecisionOutcome,
    type FeatureFlagScheduleDecisionRecordInput,
    type FeatureFlagScheduleRecord,
} from '../feature-flag.model'

import type { FeatureFlagPatch } from './feature-flag.repository'

export type FeatureFlagScheduleRepositoryShape = {
    readonly listSchedules: (
        flagId: string
    ) => Effect.Effect<
        readonly FeatureFlagScheduleRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findScheduleById: (
        scheduleId: string
    ) => Effect.Effect<
        FeatureFlagScheduleRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertSchedule: (
        input: FeatureFlagScheduleCreateRecordInput
    ) => Effect.Effect<FeatureFlagScheduleRecord, StorageFailure, DatabasePort>
    readonly decideSchedule: (
        scheduleId: string,
        input: FeatureFlagScheduleDecisionRecordInput
    ) => Effect.Effect<
        FeatureFlagScheduleDecisionOutcome,
        StorageFailure,
        DatabasePort
    >
    readonly cancelSchedule: (
        scheduleId: string,
        actorId: string,
        note: string,
        at: Date
    ) => Effect.Effect<
        FeatureFlagScheduleCancelOutcome,
        StorageFailure,
        DatabasePort
    >
    readonly listDueSchedules: (input: {
        readonly flagId?: string
        readonly at: Date
        readonly limit?: number
    }) => Effect.Effect<
        readonly FeatureFlagScheduleRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly listDueSchedulesForBackground: (input: {
        readonly at: Date
        readonly limit: number
    }) => Effect.Effect<
        readonly FeatureFlagScheduleRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly applyDueSchedule: (
        organizationId: string,
        scheduleId: string,
        at: Date
    ) => Effect.Effect<FeatureFlagDueOutcome, StorageFailure, DatabasePort>
    readonly resolveApprovalAuthority: (input: {
        readonly organizationId: string
        readonly actorId: string
        readonly flagId: string
        readonly at: Date
    }) => Effect.Effect<
        FeatureFlagApprovalAuthority,
        StorageFailure,
        DatabasePort
    >
    readonly findUser: (userId: string) => Effect.Effect<
        {
            readonly id: string
            readonly role: string
            readonly banned: boolean
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly isOrganizationMember: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly flagExistsInOrganization: (
        organizationId: string,
        flagId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly listDelegations: () => Effect.Effect<
        readonly FeatureFlagApprovalDelegationRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findDelegationById: (
        delegationId: string
    ) => Effect.Effect<
        FeatureFlagApprovalDelegationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertDelegation: (
        input: FeatureFlagDelegationCreateRecordInput
    ) => Effect.Effect<
        FeatureFlagApprovalDelegationRecord,
        StorageFailure,
        DatabasePort
    >
    readonly revokeDelegation: (
        delegationId: string,
        actorId: string,
        at: Date
    ) => Effect.Effect<
        FeatureFlagApprovalDelegationRecord,
        StorageFailure,
        DatabasePort
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toScheduleRecord = (
    row: FeatureFlagScheduleRow
): FeatureFlagScheduleRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    flagId: row.flagId,
    flagScopeKind: row.flagScopeKind,
    scopeRef: row.scopeRef,
    patch: row.patch,
    baseRowVersion: row.baseRowVersion,
    scheduledFor: row.scheduledFor.toISOString(),
    status: row.status,
    requestedBy: row.requestedBy,
    approvedBy: row.approvedBy,
    approvedAt: iso(row.approvedAt),
    appliedAt: iso(row.appliedAt),
    appliedBy: row.appliedBy,
    failureCode: row.failureCode,
    failureReason: row.failureReason,
    cancelledBy: row.cancelledBy,
    cancelledAt: iso(row.cancelledAt),
    cancelNote: row.cancelNote,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toDelegationRecord = (
    row: FeatureFlagApprovalDelegationRow
): FeatureFlagApprovalDelegationRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    delegatorId: row.delegatorId,
    delegateId: row.delegateId,
    scopeKind: row.scopeKind,
    flagId: row.flagId,
    startsAt: row.startsAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: iso(row.revokedAt),
    revokedBy: row.revokedBy,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

type FlagRow = typeof featureFlags.$inferSelect
const toFlagRecord = (row: FlagRow): FeatureFlagRecord => ({
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    kind: row.kind,
    value: row.value,
    enabled: row.enabled,
    scopeKind: row.scopeKind,
    scopeRef: row.scopeRef,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    priority: row.priority,
    rolloutPercentage: row.rolloutPercentage,
    rowVersion: row.rowVersion,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const patchColumns = (
    patch: FeatureFlagPatch
): Partial<typeof featureFlags.$inferInsert> => ({
    name: patch.name,
    description: patch.description,
    kind: patch.kind,
    value: patch.value,
    enabled: patch.enabled,
    scopeKind: patch.scopeKind,
    scopeRef: patch.scopeRef,
    projectId: patch.projectId,
    environmentId: patch.environmentId,
    serviceId: patch.serviceId,
    priority: patch.priority,
    rolloutPercentage: patch.rolloutPercentage,
    updatedBy: patch.updatedBy,
})

type DbLike = GlobalDatabase | GlobalTransaction

async function authorityOf(
    db: DbLike,
    input: {
        readonly organizationId: string
        readonly actorId: string
        readonly flagId: string
        readonly at: Date
    }
): Promise<FeatureFlagApprovalAuthority> {
    const [actor] = await db
        .select({
            id: user.id,
            role: user.role,
            banned: user.banned,
        })
        .from(user)
        .where(eq(user.id, input.actorId))
        .limit(1)
    if (actor === undefined) {
        return { allowed: false, direct: false, delegationId: null }
    }
    if (hasDirectApprovalAuthority(actor)) {
        return { allowed: true, direct: true, delegationId: null }
    }
    const delegations = await db
        .select()
        .from(featureFlagApprovalDelegations)
        .where(
            and(
                eq(
                    featureFlagApprovalDelegations.organizationId,
                    input.organizationId
                ),
                eq(featureFlagApprovalDelegations.delegateId, input.actorId),
                sql`${featureFlagApprovalDelegations.revokedAt} IS NULL`,
                lte(featureFlagApprovalDelegations.startsAt, input.at),
                sql`${featureFlagApprovalDelegations.expiresAt} > ${input.at}`,
                sql`(
                    ${featureFlagApprovalDelegations.scopeKind} = 'organization'
                    OR (${featureFlagApprovalDelegations.scopeKind} = 'flag'
                        AND ${featureFlagApprovalDelegations.flagId} = ${input.flagId})
                )`
            )
        )
    if (delegations.length === 0) {
        return { allowed: false, direct: false, delegationId: null }
    }
    // The delegate must still belong to the organization, and the delegator must
    // still be an unbanned platform administrator. A delegation cannot outlive
    // the authority it borrowed.
    const [membership] = await db
        .select({ id: organizationMember.id })
        .from(organizationMember)
        .where(
            and(
                eq(organizationMember.organizationId, input.organizationId),
                eq(organizationMember.userId, input.actorId)
            )
        )
        .limit(1)
    if (membership === undefined) {
        return { allowed: false, direct: false, delegationId: null }
    }
    for (const delegation of delegations) {
        const [delegator] = await db
            .select({ role: user.role, banned: user.banned })
            .from(user)
            .where(eq(user.id, delegation.delegatorId))
            .limit(1)
        if (delegator === undefined) continue
        if (!hasDirectApprovalAuthority(delegator)) continue
        if (delegator.role !== 'superAdmin' && delegator.role !== 'admin') {
            continue
        }
        return {
            allowed: true,
            direct: false,
            delegationId: delegation.id,
        }
    }
    return { allowed: false, direct: false, delegationId: null }
}

export class FeatureFlagScheduleRepository extends Context.Service<
    FeatureFlagScheduleRepository,
    FeatureFlagScheduleRepositoryShape
>()('bff/FeatureFlagScheduleRepository') {
    static readonly live = class FeatureFlagScheduleRepositoryImpl implements FeatureFlagScheduleRepositoryShape {
        listSchedules(
            flagId: string
        ): ReturnType<FeatureFlagScheduleRepositoryShape['listSchedules']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(featureFlagSchedules)
                        .where(
                            and(
                                eq(
                                    featureFlagSchedules.organizationId,
                                    organizationId
                                ),
                                eq(featureFlagSchedules.flagId, flagId)
                            )
                        )
                        .orderBy(
                            asc(featureFlagSchedules.scheduledFor),
                            asc(featureFlagSchedules.id)
                        )
                    return rows.map(toScheduleRecord)
                })
            })
        }

        findScheduleById(
            scheduleId: string
        ): ReturnType<FeatureFlagScheduleRepositoryShape['findScheduleById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(featureFlagSchedules)
                        .where(
                            and(
                                eq(featureFlagSchedules.id, scheduleId),
                                eq(
                                    featureFlagSchedules.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toScheduleRecord(row)
                })
            })
        }

        insertSchedule(
            input: FeatureFlagScheduleCreateRecordInput
        ): ReturnType<FeatureFlagScheduleRepositoryShape['insertSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(featureFlagSchedules)
                        .values({
                            organizationId,
                            flagId: input.flagId,
                            flagScopeKind: input.flagScopeKind,
                            scopeRef: input.scopeRef,
                            patch: input.patch,
                            baseRowVersion: input.baseRowVersion,
                            scheduledFor: new Date(input.scheduledFor),
                            status: input.status,
                            requestedBy: input.requestedBy,
                            note: input.note,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'feature flag schedule insert returned no row'
                        )
                    }
                    return toScheduleRecord(row)
                })
            })
        }

        decideSchedule(
            scheduleId: string,
            input: FeatureFlagScheduleDecisionRecordInput
        ): ReturnType<FeatureFlagScheduleRepositoryShape['decideSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) =>
                    db.transaction(
                        async (
                            tx
                        ): Promise<FeatureFlagScheduleDecisionOutcome> => {
                            const [current] = await tx
                                .select()
                                .from(featureFlagSchedules)
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        )
                                    )
                                )
                                .limit(1)
                                .for('update')
                            if (current === undefined)
                                return { kind: 'not_found' }

                            if (
                                input.decision === 'approved' &&
                                current.status === 'approved' &&
                                current.approvedBy === input.approverId
                            ) {
                                const [existing] = await tx
                                    .select()
                                    .from(featureFlagChangeApprovals)
                                    .where(
                                        and(
                                            eq(
                                                featureFlagChangeApprovals.scheduleId,
                                                scheduleId
                                            ),
                                            eq(
                                                featureFlagChangeApprovals.approverId,
                                                input.approverId
                                            ),
                                            eq(
                                                featureFlagChangeApprovals.decision,
                                                'approved'
                                            )
                                        )
                                    )
                                    .limit(1)
                                if (existing !== undefined) {
                                    return {
                                        kind: 'idempotent',
                                        schedule: toScheduleRecord(current),
                                    }
                                }
                            }
                            if (current.status !== 'pending_approval') {
                                return {
                                    kind: 'conflict',
                                    schedule: toScheduleRecord(current),
                                }
                            }

                            const inserted = await tx
                                .insert(featureFlagChangeApprovals)
                                .values({
                                    organizationId,
                                    scheduleId,
                                    approverId: input.approverId,
                                    decision: input.decision,
                                    reason: input.reason,
                                    delegationId: input.delegationId,
                                    decidedAt: new Date(input.decidedAt),
                                })
                                .onConflictDoNothing({
                                    target: [
                                        featureFlagChangeApprovals.scheduleId,
                                        featureFlagChangeApprovals.approverId,
                                    ],
                                })
                                .returning({
                                    id: featureFlagChangeApprovals.id,
                                })
                            if (inserted.length === 0) {
                                // The approver already decided this schedule; only an
                                // identical approval is idempotent, otherwise conflict.
                                return {
                                    kind: 'conflict',
                                    schedule: toScheduleRecord(current),
                                }
                            }

                            const decidedAt = new Date(input.decidedAt)
                            const [updated] = await tx
                                .update(featureFlagSchedules)
                                .set({
                                    status:
                                        input.decision === 'approved'
                                            ? 'approved'
                                            : 'rejected',
                                    ...(input.decision === 'approved'
                                        ? {
                                              approvedBy: input.approverId,
                                              approvedAt: decidedAt,
                                          }
                                        : {}),
                                    ...(input.decision === 'rejected'
                                        ? { failureReason: input.reason }
                                        : {}),
                                    updatedAt: decidedAt,
                                })
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        ),
                                        eq(
                                            featureFlagSchedules.status,
                                            'pending_approval'
                                        )
                                    )
                                )
                                .returning()
                            if (updated === undefined) {
                                return {
                                    kind: 'conflict',
                                    schedule: toScheduleRecord(current),
                                }
                            }
                            return {
                                kind: 'updated',
                                schedule: toScheduleRecord(updated),
                            }
                        }
                    )
                )
            })
        }

        cancelSchedule(
            scheduleId: string,
            actorId: string,
            note: string,
            at: Date
        ): ReturnType<FeatureFlagScheduleRepositoryShape['cancelSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) =>
                    db.transaction(
                        async (
                            tx
                        ): Promise<FeatureFlagScheduleCancelOutcome> => {
                            const [current] = await tx
                                .select()
                                .from(featureFlagSchedules)
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        )
                                    )
                                )
                                .limit(1)
                                .for('update')
                            if (current === undefined)
                                return { kind: 'not_found' }
                            if (
                                current.status !== 'pending_approval' &&
                                current.status !== 'approved'
                            ) {
                                return {
                                    kind: 'conflict',
                                    schedule: toScheduleRecord(current),
                                }
                            }
                            const [updated] = await tx
                                .update(featureFlagSchedules)
                                .set({
                                    status: 'cancelled',
                                    cancelledBy: actorId,
                                    cancelledAt: at,
                                    cancelNote: note,
                                    updatedAt: at,
                                })
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        ),
                                        inArray(featureFlagSchedules.status, [
                                            'pending_approval',
                                            'approved',
                                        ])
                                    )
                                )
                                .returning()
                            if (updated === undefined) {
                                return {
                                    kind: 'conflict',
                                    schedule: toScheduleRecord(current),
                                }
                            }
                            return {
                                kind: 'updated',
                                schedule: toScheduleRecord(updated),
                            }
                        }
                    )
                )
            })
        }

        listDueSchedules(input: {
            readonly flagId?: string
            readonly at: Date
            readonly limit?: number
        }): ReturnType<FeatureFlagScheduleRepositoryShape['listDueSchedules']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(featureFlagSchedules.organizationId, organizationId),
                        lte(featureFlagSchedules.scheduledFor, input.at),
                        inArray(featureFlagSchedules.status, [
                            'pending_approval',
                            'approved',
                        ]),
                        ...(input.flagId === undefined
                            ? []
                            : [eq(featureFlagSchedules.flagId, input.flagId)]),
                    ]
                    const rows = await db
                        .select()
                        .from(featureFlagSchedules)
                        .where(and(...clauses))
                        .orderBy(
                            asc(featureFlagSchedules.scheduledFor),
                            asc(featureFlagSchedules.id)
                        )
                        .limit(Math.max(1, input.limit ?? 100))
                    return rows.map(toScheduleRecord)
                })
            })
        }

        listDueSchedulesForBackground(input: {
            readonly at: Date
            readonly limit: number
        }): ReturnType<
            FeatureFlagScheduleRepositoryShape['listDueSchedulesForBackground']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(featureFlagSchedules)
                        .where(
                            and(
                                lte(
                                    featureFlagSchedules.scheduledFor,
                                    input.at
                                ),
                                inArray(featureFlagSchedules.status, [
                                    'pending_approval',
                                    'approved',
                                ])
                            )
                        )
                        .orderBy(
                            asc(featureFlagSchedules.scheduledFor),
                            asc(featureFlagSchedules.id)
                        )
                        .limit(Math.max(1, input.limit))
                    return rows.map(toScheduleRecord)
                })
            })
        }

        applyDueSchedule(
            organizationId: string,
            scheduleId: string,
            at: Date
        ): ReturnType<FeatureFlagScheduleRepositoryShape['applyDueSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db.transaction(
                        async (tx): Promise<FeatureFlagDueOutcome> => {
                            const [schedule] = await tx
                                .select()
                                .from(featureFlagSchedules)
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        )
                                    )
                                )
                                .limit(1)
                                .for('update')
                            if (schedule === undefined)
                                return { kind: 'not_found' }
                            if (
                                schedule.scheduledFor.getTime() > at.getTime()
                            ) {
                                return { kind: 'not_due' }
                            }
                            if (schedule.status === 'pending_approval') {
                                return {
                                    kind: 'pending_approval',
                                    organizationId,
                                    schedule: toScheduleRecord(schedule),
                                    code: 'flag_change_pending_approval',
                                }
                            }
                            if (schedule.status !== 'approved') {
                                return { kind: 'not_due' }
                            }

                            const refuse = async (
                                code: FeatureFlagScheduleFailureCode,
                                reason: string
                            ): Promise<FeatureFlagDueOutcome> => {
                                const [updated] = await tx
                                    .update(featureFlagSchedules)
                                    .set({
                                        status: 'refused',
                                        failureCode: code,
                                        failureReason: reason,
                                        updatedAt: at,
                                    })
                                    .where(
                                        and(
                                            eq(
                                                featureFlagSchedules.id,
                                                scheduleId
                                            ),
                                            eq(
                                                featureFlagSchedules.organizationId,
                                                organizationId
                                            ),
                                            eq(
                                                featureFlagSchedules.status,
                                                'approved'
                                            )
                                        )
                                    )
                                    .returning()
                                if (updated === undefined)
                                    return { kind: 'not_due' }
                                return {
                                    kind: 'refused',
                                    organizationId,
                                    schedule: toScheduleRecord(updated),
                                    code,
                                    reason,
                                }
                            }

                            if (schedule.approvedBy === null) {
                                return refuse(
                                    'flag_change_pending_approval',
                                    'The scheduled change has no approver on record.'
                                )
                            }
                            const authority = await authorityOf(tx, {
                                organizationId,
                                actorId: schedule.approvedBy,
                                flagId: schedule.flagId,
                                at,
                            })
                            if (!authority.allowed) {
                                return refuse(
                                    'flag_change_pending_approval',
                                    'The approver no longer has authority to approve this change.'
                                )
                            }

                            const [flag] = await tx
                                .select()
                                .from(featureFlags)
                                .where(
                                    and(
                                        eq(featureFlags.id, schedule.flagId),
                                        eq(
                                            featureFlags.organizationId,
                                            organizationId
                                        )
                                    )
                                )
                                .limit(1)
                                .for('update')
                            if (flag === undefined) {
                                return refuse(
                                    'flag_schedule_conflict',
                                    'The flag no longer exists in this organization.'
                                )
                            }
                            if (
                                flag.scopeKind !== schedule.flagScopeKind ||
                                flag.scopeRef !== schedule.scopeRef
                            ) {
                                return refuse(
                                    'flag_schedule_conflict',
                                    'The flag scope changed after the change was scheduled.'
                                )
                            }
                            if (flag.rowVersion !== schedule.baseRowVersion) {
                                return refuse(
                                    'flag_schedule_conflict',
                                    'The flag changed after the change was scheduled.'
                                )
                            }

                            const current = toFlagRecord(flag)
                            const merged = mergeScheduledPatch(
                                current,
                                schedule.patch
                            )
                            if (!merged.ok) {
                                return refuse(
                                    'flag_schedule_conflict',
                                    merged.reason
                                )
                            }
                            const next = merged.next
                            const [updatedFlag] = await tx
                                .update(featureFlags)
                                .set({
                                    ...patchColumns({
                                        name: next.name,
                                        description: next.description,
                                        kind: next.kind,
                                        value: next.value,
                                        enabled: next.enabled,
                                        priority: next.priority,
                                        rolloutPercentage:
                                            next.rolloutPercentage,
                                        updatedBy: schedule.approvedBy,
                                    }),
                                    rowVersion: sql`${featureFlags.rowVersion} + 1`,
                                    updatedAt: at,
                                })
                                .where(
                                    and(
                                        eq(featureFlags.id, schedule.flagId),
                                        eq(
                                            featureFlags.organizationId,
                                            organizationId
                                        ),
                                        eq(
                                            featureFlags.rowVersion,
                                            schedule.baseRowVersion
                                        )
                                    )
                                )
                                .returning()
                            if (updatedFlag === undefined) {
                                return refuse(
                                    'flag_schedule_conflict',
                                    'The flag changed while the scheduled change was applying.'
                                )
                            }
                            const applied = toFlagRecord(updatedFlag)
                            await tx.insert(featureFlagEvents).values({
                                flagId: schedule.flagId,
                                organizationId,
                                action: eventActionFor(current, applied),
                                actorId: schedule.approvedBy,
                                before: toFeatureFlagSnapshot(current),
                                after: toFeatureFlagSnapshot(applied),
                                note: schedule.note,
                            })
                            const [appliedSchedule] = await tx
                                .update(featureFlagSchedules)
                                .set({
                                    status: 'applied',
                                    appliedAt: at,
                                    appliedBy: schedule.approvedBy,
                                    updatedAt: at,
                                })
                                .where(
                                    and(
                                        eq(featureFlagSchedules.id, scheduleId),
                                        eq(
                                            featureFlagSchedules.organizationId,
                                            organizationId
                                        ),
                                        eq(
                                            featureFlagSchedules.status,
                                            'approved'
                                        )
                                    )
                                )
                                .returning()
                            if (appliedSchedule === undefined) {
                                throw new Error(
                                    'schedule apply lost its conditional update'
                                )
                            }
                            return {
                                kind: 'applied',
                                organizationId,
                                schedule: toScheduleRecord(appliedSchedule),
                                flag: applied,
                            }
                        }
                    )
                )
            })
        }

        resolveApprovalAuthority(input: {
            readonly organizationId: string
            readonly actorId: string
            readonly flagId: string
            readonly at: Date
        }): ReturnType<
            FeatureFlagScheduleRepositoryShape['resolveApprovalAuthority']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    authorityOf(db, input)
                )
            })
        }

        findUser(
            userId: string
        ): ReturnType<FeatureFlagScheduleRepositoryShape['findUser']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            id: user.id,
                            role: user.role,
                            banned: user.banned,
                        })
                        .from(user)
                        .where(eq(user.id, userId))
                        .limit(1)
                    if (row === undefined) return null
                    return {
                        id: row.id,
                        role: row.role,
                        banned: row.banned ?? false,
                    }
                })
            })
        }

        isOrganizationMember(
            organizationId: string,
            userId: string
        ): ReturnType<
            FeatureFlagScheduleRepositoryShape['isOrganizationMember']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: organizationMember.id })
                        .from(organizationMember)
                        .where(
                            and(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                ),
                                eq(organizationMember.userId, userId)
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }

        flagExistsInOrganization(
            organizationId: string,
            flagId: string
        ): ReturnType<
            FeatureFlagScheduleRepositoryShape['flagExistsInOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: featureFlags.id })
                        .from(featureFlags)
                        .where(
                            and(
                                eq(featureFlags.id, flagId),
                                eq(featureFlags.organizationId, organizationId)
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }

        listDelegations(): ReturnType<
            FeatureFlagScheduleRepositoryShape['listDelegations']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(featureFlagApprovalDelegations)
                        .where(
                            eq(
                                featureFlagApprovalDelegations.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(desc(featureFlagApprovalDelegations.createdAt))
                    return rows.map(toDelegationRecord)
                })
            })
        }

        findDelegationById(
            delegationId: string
        ): ReturnType<
            FeatureFlagScheduleRepositoryShape['findDelegationById']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(featureFlagApprovalDelegations)
                        .where(
                            and(
                                eq(
                                    featureFlagApprovalDelegations.id,
                                    delegationId
                                ),
                                eq(
                                    featureFlagApprovalDelegations.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toDelegationRecord(row)
                })
            })
        }

        insertDelegation(
            input: FeatureFlagDelegationCreateRecordInput
        ): ReturnType<FeatureFlagScheduleRepositoryShape['insertDelegation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(featureFlagApprovalDelegations)
                        .values({
                            organizationId,
                            delegatorId: input.delegatorId,
                            delegateId: input.delegateId,
                            scopeKind: input.scopeKind,
                            flagId: input.flagId,
                            startsAt: new Date(input.startsAt),
                            expiresAt: new Date(input.expiresAt),
                            note: input.note,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error('delegation insert returned no row')
                    }
                    return toDelegationRecord(row)
                })
            })
        }

        revokeDelegation(
            delegationId: string,
            actorId: string,
            at: Date
        ): ReturnType<FeatureFlagScheduleRepositoryShape['revokeDelegation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(featureFlagApprovalDelegations)
                        .set({
                            revokedAt: at,
                            revokedBy: actorId,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(
                                    featureFlagApprovalDelegations.id,
                                    delegationId
                                ),
                                eq(
                                    featureFlagApprovalDelegations.organizationId,
                                    organizationId
                                ),
                                sql`${featureFlagApprovalDelegations.revokedAt} IS NULL`
                            )
                        )
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'delegation revoke matched no active row'
                        )
                    }
                    return toDelegationRecord(row)
                })
            })
        }
    }
}
