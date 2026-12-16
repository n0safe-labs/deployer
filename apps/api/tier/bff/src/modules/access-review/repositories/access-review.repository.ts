import { and, asc, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { AccessReviewStatus } from '@deployer/bff-contracts'
import {
    accessReviewCampaign,
    accessReviewEvent,
    accessReviewItem,
    accessReviewReminder,
    type AccessReviewCampaignRow,
    type AccessReviewEventRow,
    type AccessReviewItemRow,
    type AccessReviewReminderRow,
} from '@deployer/schema/global/identity/access-review'
import { user } from '@deployer/schema/global/identity/auth'
import { projectCollaborators } from '@deployer/schema/global/project/deployment'
import { groupGrants, groups } from '@deployer/schema/global/project/group'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    MAX_PROJECT_GROUP_SNAPSHOT_GROUPS,
    traverseGroupSubtree,
} from '../services/access-review.rules'

/** The row the service inserts for a new campaign. Ids and timestamps are database-owned. */
export type NewAccessReviewCampaign = {
    readonly organizationId: string
    readonly name: string
    readonly scope: 'organization' | 'project' | 'role'
    readonly projectId: string | null
    readonly roleId: string | null
    readonly roleName: string | null
    readonly status: AccessReviewStatus
    readonly recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
    readonly dueAt: Date | null
    readonly reviewerUserIds: readonly string[]
    readonly createdBy: string
    readonly previousCampaignId: string | null
    readonly nextDueAt: Date | null
}

/** One frozen grant, as the snapshot builder produces it. */
export type NewAccessReviewItem = {
    readonly subjectUserId: string
    readonly subjectLabel: string
    readonly grantKind:
        | 'organization_member'
        | 'role_grant'
        | 'platform_role'
        | 'project_collaborator'
        | 'group_grant'
    readonly grantRef: Readonly<Record<string, unknown>>
    readonly grantSnapshot: Readonly<Record<string, unknown>>
    readonly grantKey: string
}

/** One legacy project membership row, joined with the account it names. */
export type ProjectCollaboratorAccessRow = {
    readonly id: string
    readonly userId: string
    readonly role: string
    readonly name: string
    readonly email: string
}

/** One group grant on a project's group subtree, with the group and user it names. */
export type ProjectGroupGrantAccessRow = {
    readonly id: string
    readonly groupId: string
    readonly groupName: string
    /** True when the grant sits on the project root group (the 0108 mirror target). */
    readonly rootGroup: boolean
    readonly subjectType: 'user' | 'role'
    readonly subjectId: string
    readonly role: string
    readonly name: string | null
    readonly email: string | null
}

export type AccessReviewCampaignPatch = {
    readonly status?: AccessReviewStatus
    readonly startedAt?: Date | null
    readonly completedAt?: Date | null
    readonly nextDueAt?: Date | null
    readonly updatedAt?: Date
}

export type AccessReviewListFilter = {
    readonly organizationId: string
    readonly status?: AccessReviewStatus | undefined
    readonly scope?: 'organization' | 'project' | 'role' | undefined
    readonly roleId?: string | undefined
    readonly beforeId?: string | undefined
    readonly limit: number
}

export type AccessReviewCampaignPage = {
    readonly rows: readonly AccessReviewCampaignRow[]
    readonly hasMore: boolean
}

/** The minimal item facts the list counters need; the list does not load full snapshots. */
export type AccessReviewItemFactsRow = {
    readonly campaignId: string
    readonly decision: 'keep' | 'revoke' | 'flag' | null
    readonly appliedAt: Date | null
    readonly applyError: string | null
}

export type NewAccessReviewEvent = {
    readonly campaignId: string
    readonly itemId: string | null
    readonly kind: AccessReviewEventRow['kind']
    readonly actorUserId: string | null
    readonly detail: Readonly<Record<string, unknown>>
}

/** One persisted reminder attempt. Ids and timestamps are database-owned. */
export type NewAccessReviewReminder = {
    readonly campaignId: string
    readonly requestedBy: string
    readonly status: 'sent' | 'refused'
    readonly dependency: string | null
    readonly reason: string
}

/**
 * The persistence port for review campaigns.
 *
 * ── WHY THE BFF OWNS THESE TABLES ───────────────────────────────────────────
 * A campaign is the edge's evidence of a screen action: it composes identity grants, stores the
 * reviewer's decision and calls identity to revoke. No service owns "what a reviewer decided at
 * the edge"; keeping it in the BFF is the same choice the audit log makes.
 *
 * ── WHY `onConflictDoNothing` IS THE INSERT POLICY ──────────────────────────
 * Starting a draft is idempotent: a retried start re-reads the same grants and inserts the same
 * `(campaign_id, grant_key)`. The unique index decides that, not a read-then-write race.
 */
export type AccessReviewRepositoryShape = {
    readonly insertCampaign: (
        row: NewAccessReviewCampaign
    ) => Effect.Effect<AccessReviewCampaignRow, StorageFailure, DatabasePort>
    readonly findCampaign: (
        id: string
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findCampaignByPrevious: (
        previousCampaignId: string
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly listCampaigns: (
        filter: AccessReviewListFilter
    ) => Effect.Effect<AccessReviewCampaignPage, StorageFailure, DatabasePort>
    readonly updateCampaign: (
        id: string,
        patch: AccessReviewCampaignPatch
    ) => Effect.Effect<
        AccessReviewCampaignRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertItems: (
        campaignId: string,
        rows: readonly NewAccessReviewItem[]
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly findItems: (
        campaignId: string
    ) => Effect.Effect<
        readonly AccessReviewItemRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findItem: (
        campaignId: string,
        itemId: string
    ) => Effect.Effect<AccessReviewItemRow | null, StorageFailure, DatabasePort>
    readonly setDecision: (input: {
        readonly campaignId: string
        readonly itemId: string
        readonly decision: 'keep' | 'revoke' | 'flag'
        readonly decidedBy: string
        readonly decidedAt: Date
        readonly note: string | null
    }) => Effect.Effect<
        AccessReviewItemRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly markApplied: (
        itemId: string,
        appliedAt: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly markFailed: (
        itemId: string,
        error: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** The counters for a page of campaigns in ONE read, so a list is not N+1. */
    readonly itemFactsFor: (
        campaignIds: readonly string[]
    ) => Effect.Effect<
        readonly AccessReviewItemFactsRow[],
        StorageFailure,
        DatabasePort
    >
    readonly insertEvent: (
        event: NewAccessReviewEvent
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly insertReminder: (
        row: NewAccessReviewReminder
    ) => Effect.Effect<AccessReviewReminderRow, StorageFailure, DatabasePort>
    readonly listReminders: (
        campaignId: string
    ) => Effect.Effect<
        readonly AccessReviewReminderRow[],
        StorageFailure,
        DatabasePort
    >
    /** Project-scope snapshot: legacy collaborator rows, joined to the identity user. */
    readonly listProjectCollaborators: (
        projectId: string
    ) => Effect.Effect<
        readonly ProjectCollaboratorAccessRow[],
        StorageFailure,
        DatabasePort
    >
    /** Project-scope snapshot: group grants on the project root group and its descendants. */
    readonly listProjectGroupGrants: (
        projectId: string
    ) => Effect.Effect<
        readonly ProjectGroupGrantAccessRow[],
        StorageFailure,
        DatabasePort
    >
}

const insertCampaign: AccessReviewRepositoryShape['insertCampaign'] = (
    row: NewAccessReviewCampaign
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [inserted] = await db
                .insert(accessReviewCampaign)
                .values({
                    organizationId: row.organizationId,
                    name: row.name,
                    scope: row.scope,
                    projectId: row.projectId,
                    roleId: row.roleId,
                    roleName: row.roleName,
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
                throw new Error('insert access review campaign returned no row')
            }
            return inserted
        })
    })

const findCampaign: AccessReviewRepositoryShape['findCampaign'] = (id) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .select()
                .from(accessReviewCampaign)
                .where(eq(accessReviewCampaign.id, id))
                .limit(1)
            return row ?? null
        })
    })

const findCampaignByPrevious: AccessReviewRepositoryShape['findCampaignByPrevious'] =
    (previousCampaignId: string) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(accessReviewCampaign)
                    .where(
                        eq(
                            accessReviewCampaign.previousCampaignId,
                            previousCampaignId
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })

const listCampaigns: AccessReviewRepositoryShape['listCampaigns'] = (filter) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const conditions: SQL[] = [
                eq(accessReviewCampaign.organizationId, filter.organizationId),
            ]
            if (filter.status !== undefined) {
                conditions.push(eq(accessReviewCampaign.status, filter.status))
            }
            if (filter.scope !== undefined) {
                conditions.push(eq(accessReviewCampaign.scope, filter.scope))
            }
            if (filter.roleId !== undefined) {
                conditions.push(eq(accessReviewCampaign.roleId, filter.roleId))
            }
            if (filter.beforeId !== undefined) {
                const [cursor] = await db
                    .select({
                        createdAt: accessReviewCampaign.createdAt,
                        id: accessReviewCampaign.id,
                    })
                    .from(accessReviewCampaign)
                    .where(eq(accessReviewCampaign.id, filter.beforeId))
                    .limit(1)
                if (cursor !== undefined) {
                    const cursorCondition = or(
                        lt(accessReviewCampaign.createdAt, cursor.createdAt),
                        and(
                            eq(
                                accessReviewCampaign.createdAt,
                                cursor.createdAt
                            ),
                            lt(accessReviewCampaign.id, cursor.id)
                        )
                    )
                    if (cursorCondition !== undefined) {
                        conditions.push(cursorCondition)
                    }
                }
            }
            const rows = await db
                .select()
                .from(accessReviewCampaign)
                .where(and(...conditions))
                .orderBy(
                    desc(accessReviewCampaign.createdAt),
                    desc(accessReviewCampaign.id)
                )
                .limit(filter.limit + 1)
            return {
                rows: rows.slice(0, filter.limit),
                hasMore: rows.length > filter.limit,
            }
        })
    })

const updateCampaign: AccessReviewRepositoryShape['updateCampaign'] = (
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .update(accessReviewCampaign)
                .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
                .where(eq(accessReviewCampaign.id, id))
                .returning()
            return row ?? null
        })
    })

const insertItems: AccessReviewRepositoryShape['insertItems'] = (
    campaignId,
    rows
) =>
    Effect.gen(function* () {
        if (rows.length === 0) return 0
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const inserted = await db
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
    })

const findItems: AccessReviewRepositoryShape['findItems'] = (campaignId) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
            db
                .select()
                .from(accessReviewItem)
                .where(eq(accessReviewItem.campaignId, campaignId))
                .orderBy(
                    asc(accessReviewItem.subjectLabel),
                    asc(accessReviewItem.grantKey)
                )
        )
    })

const findItem: AccessReviewRepositoryShape['findItem'] = (
    campaignId,
    itemId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .select()
                .from(accessReviewItem)
                .where(
                    and(
                        eq(accessReviewItem.campaignId, campaignId),
                        eq(accessReviewItem.id, itemId)
                    )
                )
                .limit(1)
            return row ?? null
        })
    })

const setDecision: AccessReviewRepositoryShape['setDecision'] = (input) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .update(accessReviewItem)
                .set({
                    decision: input.decision,
                    decidedBy: input.decidedBy,
                    decidedAt: input.decidedAt,
                    note: input.note,
                })
                .where(
                    and(
                        eq(accessReviewItem.campaignId, input.campaignId),
                        eq(accessReviewItem.id, input.itemId)
                    )
                )
                .returning()
            return row ?? null
        })
    })

const markApplied: AccessReviewRepositoryShape['markApplied'] = (
    itemId,
    appliedAt
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        yield* storage(database, async (db) => {
            await db
                .update(accessReviewItem)
                .set({ appliedAt, applyError: null })
                .where(eq(accessReviewItem.id, itemId))
        })
    })

const markFailed: AccessReviewRepositoryShape['markFailed'] = (itemId, error) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        yield* storage(database, async (db) => {
            await db
                .update(accessReviewItem)
                .set({ appliedAt: null, applyError: error })
                .where(eq(accessReviewItem.id, itemId))
        })
    })

const itemFactsFor: AccessReviewRepositoryShape['itemFactsFor'] = (
    campaignIds
) =>
    Effect.gen(function* () {
        if (campaignIds.length === 0) return []
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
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
                            eq(accessReviewItem.campaignId, campaignId)
                        )
                    )
                )
        )
    })

const insertEvent: AccessReviewRepositoryShape['insertEvent'] = (event) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        yield* storage(database, async (db) => {
            await db.insert(accessReviewEvent).values({
                campaignId: event.campaignId,
                itemId: event.itemId,
                kind: event.kind,
                actorUserId: event.actorUserId,
                detail: { ...event.detail },
            })
        })
    })

const insertReminder: AccessReviewRepositoryShape['insertReminder'] = (row) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [inserted] = await db
                .insert(accessReviewReminder)
                .values({
                    campaignId: row.campaignId,
                    requestedBy: row.requestedBy,
                    status: row.status,
                    dependency: row.dependency,
                    reason: row.reason,
                })
                .returning()
            if (inserted === undefined) {
                throw new Error('insert access review reminder returned no row')
            }
            return inserted
        })
    })

const listReminders: AccessReviewRepositoryShape['listReminders'] = (
    campaignId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
            db
                .select()
                .from(accessReviewReminder)
                .where(eq(accessReviewReminder.campaignId, campaignId))
                .orderBy(
                    asc(accessReviewReminder.createdAt),
                    asc(accessReviewReminder.id)
                )
        )
    })

/** SQL parameter batches stay well below Postgres' bind limit on deep/wide trees. */
const GROUP_SNAPSHOT_BATCH = 1_000

const listProjectCollaborators: AccessReviewRepositoryShape['listProjectCollaborators'] =
    (projectId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        id: projectCollaborators.id,
                        userId: projectCollaborators.userId,
                        role: projectCollaborators.role,
                        name: user.name,
                        email: user.email,
                    })
                    .from(projectCollaborators)
                    .innerJoin(user, eq(user.id, projectCollaborators.userId))
                    .where(eq(projectCollaborators.projectId, projectId))
                return rows.map((row) => ({
                    id: row.id,
                    userId: row.userId,
                    role: row.role,
                    name: row.name,
                    email: row.email,
                }))
            })
        })

const listProjectGroupGrants: AccessReviewRepositoryShape['listProjectGroupGrants'] =
    (projectId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const roots = await db
                    .select({
                        id: groups.id,
                        name: groups.name,
                        projectId: groups.projectId,
                    })
                    .from(groups)
                    .where(eq(groups.projectId, projectId))
                if (roots.length === 0) return []
                const subtree = await traverseGroupSubtree(
                    roots,
                    async (parentIds) => {
                        const children: {
                            id: string
                            name: string
                            projectId: string | null
                        }[] = []
                        for (
                            let offset = 0;
                            offset < parentIds.length;
                            offset += GROUP_SNAPSHOT_BATCH
                        ) {
                            const batch = parentIds.slice(
                                offset,
                                offset + GROUP_SNAPSHOT_BATCH
                            )
                            const rows = await db
                                .select({
                                    id: groups.id,
                                    name: groups.name,
                                    projectId: groups.projectId,
                                })
                                .from(groups)
                                .where(inArray(groups.parentId, batch))
                            children.push(...rows)
                        }
                        return children
                    },
                    { projectId }
                )
                if (subtree.truncated) {
                    throw new Error(
                        `project group snapshot truncated at ${String(MAX_PROJECT_GROUP_SNAPSHOT_GROUPS)} groups for project ${projectId}`
                    )
                }
                const groupIds = subtree.groups.map((row) => row.id)
                const grants: ProjectGroupGrantAccessRow[] = []
                for (
                    let offset = 0;
                    offset < groupIds.length;
                    offset += GROUP_SNAPSHOT_BATCH
                ) {
                    const batch = groupIds.slice(
                        offset,
                        offset + GROUP_SNAPSHOT_BATCH
                    )
                    const rows = await db
                        .select({
                            id: groupGrants.id,
                            groupId: groupGrants.groupId,
                            groupName: groups.name,
                            subjectType: groupGrants.subjectType,
                            subjectId: groupGrants.subjectId,
                            role: groupGrants.role,
                            name: user.name,
                            email: user.email,
                        })
                        .from(groupGrants)
                        .innerJoin(groups, eq(groups.id, groupGrants.groupId))
                        .leftJoin(
                            user,
                            and(
                                eq(groupGrants.subjectType, 'user'),
                                eq(user.id, groupGrants.subjectId)
                            )
                        )
                        .where(inArray(groupGrants.groupId, batch))
                    grants.push(
                        ...rows.map((row): ProjectGroupGrantAccessRow => ({
                            id: row.id,
                            groupId: row.groupId,
                            groupName: row.groupName,
                            rootGroup: subtree.rootIds.has(row.groupId),
                            subjectType: row.subjectType,
                            subjectId: row.subjectId,
                            role: row.role,
                            name: row.name ?? null,
                            email: row.email ?? null,
                        }))
                    )
                }
                return grants
            })
        })

/**
 * The repository tag and its one implementation.
 *
 * The BFF owns the campaign tables; identity remains the only writer of the grants the snapshot
 * reads. The shape stays a value-in/Effect-out port so a spec can provide an in-memory fake and
 * the service never touches Drizzle.
 */
export class AccessReviewRepository extends Context.Service<
    AccessReviewRepository,
    AccessReviewRepositoryShape
>()('bff/AccessReviewRepository') {
    static readonly live = class AccessReviewRepositoryImpl implements AccessReviewRepositoryShape {
        insertCampaign = insertCampaign
        findCampaign = findCampaign
        findCampaignByPrevious = findCampaignByPrevious
        listCampaigns = listCampaigns
        updateCampaign = updateCampaign
        insertItems = insertItems
        findItems = findItems
        findItem = findItem
        setDecision = setDecision
        markApplied = markApplied
        markFailed = markFailed
        itemFactsFor = itemFactsFor
        insertEvent = insertEvent
        insertReminder = insertReminder
        listReminders = listReminders
        listProjectCollaborators = listProjectCollaborators
        listProjectGroupGrants = listProjectGroupGrants
    }
}
