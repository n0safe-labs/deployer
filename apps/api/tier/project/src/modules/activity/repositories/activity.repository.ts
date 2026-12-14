import { randomUUID } from 'crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    lte,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { resolveNodeId } from '@deployer/env'
import {
    projectActivityEvents,
    type ProjectActivityActorKind,
    type ProjectActivityEventRow,
    type ProjectActivityResourceKind,
} from '@deployer/schema/global/project/project-activity'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { watchSubscriptions } from '@deployer/schema/global/project/watch-subscription'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

import { attempt } from '@/modules/project/project-effects'

import {
    projectActivityRecordedEnvelope,
    projectActivityRecordedTopic,
} from '../domain/activity-event'

import type { WatchSubscriptionRow } from '@deployer/schema/global/project/watch-subscription'

/** One `activity.record` write, as the recorder hands it to the store. */
export type RecordActivityInput = {
    readonly organizationId: string
    readonly projectId: string
    readonly actorId: string | null
    readonly actorKind: ProjectActivityActorKind
    readonly kind: string
    readonly resourceKind: ProjectActivityResourceKind
    readonly resourceId: string
    readonly resourceLabel: string | null
    readonly href: string
    readonly detail: string | null
    readonly metadata: Record<string, unknown>
    /**
     * Users a `comment_posted` write mentions. Unioned into the fan-out
     * recipients at write time (see `activity-event.ts`); empty otherwise.
     */
    readonly mentionUserIds: readonly string[]
}

export type RecordActivityOutcome = {
    readonly id: string
    readonly createdAt: Date
    /** Watchers ∪ mentions, minus the actor — what the envelope carried. */
    readonly recipientUserIds: readonly string[]
}

export type ActivityEventFilter = {
    readonly projectId: string
    readonly kinds?: readonly string[]
    readonly actorId?: string
    readonly from?: Date
    readonly to?: Date
    readonly page: number
    readonly pageSize: number
}

/**
 * The activity feed and watch subscriptions (D05, migrations 0192/0193).
 *
 * Reads follow the neighbouring stores: `DatabasePort` for plain selects
 * (`attempt` lifts the promise), `ProjectDb` when a write must be atomic.
 * The one atomic write that matters is `recordWithOutbox`: the feed row, the
 * recipient computation and the `project.activity.recorded` outbox envelope
 * commit together or not at all, so a delivered fan-out can never name an
 * activity row that does not exist.
 */
class ActivityStoreImpl {
    /** The owning project's tenant stamp, read off its row (never the caller's claim). */
    findProjectOrganizationId(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ organizationId: projects.organizationId })
                    .from(projects)
                    .where(eq(projects.id, projectId))
                    .limit(1)
                return row?.organizationId ?? null
            })
        })
    }

    /** The project a service belongs to, for the watch visibility check. */
    findServiceProject(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({
                        projectId: services.projectId,
                        name: services.name,
                    })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                return row ?? null
            })
        })
    }

    /**
     * Insert one feed entry and its fan-out envelope in one transaction.
     *
     * Recipients are computed INSIDE the transaction from the watch rows as
     * they stand at write time: watchers of the project itself
     * (`resource_kind='project'`, `resource_id=projectId`) or of the exact
     * resource the entry points at, UNION the writer's `mentionUserIds`,
     * MINUS the actor (nobody is notified about their own act).
     */
    recordWithOutbox(input: RecordActivityInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const watcherRows = yield* database.use((tx) =>
                        tx
                            .select({ userId: watchSubscriptions.userId })
                            .from(watchSubscriptions)
                            .where(
                                and(
                                    eq(
                                        watchSubscriptions.projectId,
                                        input.projectId
                                    ),
                                    or(
                                        and(
                                            eq(
                                                watchSubscriptions.resourceKind,
                                                'project'
                                            ),
                                            eq(
                                                watchSubscriptions.resourceId,
                                                input.projectId
                                            )
                                        ),
                                        and(
                                            sql`${watchSubscriptions.resourceKind} = ${input.resourceKind}`,
                                            eq(
                                                watchSubscriptions.resourceId,
                                                input.resourceId
                                            )
                                        )
                                    )
                                )
                            )
                    )

                    const [row] = yield* database.use((tx) =>
                        tx
                            .insert(projectActivityEvents)
                            .values({
                                id: randomUUID(),
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                actorId: input.actorId,
                                actorKind: input.actorKind,
                                kind: input.kind,
                                resourceKind: input.resourceKind,
                                resourceId: input.resourceId,
                                resourceLabel: input.resourceLabel,
                                href: input.href,
                                detail: input.detail,
                                metadata: input.metadata,
                                createdAt: new Date(),
                            })
                            .returning()
                    )
                    if (!row) {
                        return yield* Effect.die(
                            new Error('activity insert returned no row')
                        )
                    }

                    const recipients = [
                        ...new Set([
                            ...watcherRows.map((watcher) => watcher.userId),
                            ...input.mentionUserIds,
                        ]),
                    ].filter((userId) => userId !== input.actorId)

                    const envelope = projectActivityRecordedEnvelope({
                        activityId: row.id,
                        projectId: row.projectId,
                        kind: row.kind,
                        actorId: row.actorId,
                        actorKind: row.actorKind,
                        resourceKind: row.resourceKind,
                        resourceId: row.resourceId,
                        resourceLabel: row.resourceLabel,
                        href: row.href,
                        detail: row.detail,
                        createdAt: row.createdAt.toISOString(),
                        recipientUserIds: recipients,
                        mentionUserIds: [...input.mentionUserIds],
                    })

                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values({
                            id: randomUUID(),
                            nodeId: resolveNodeId(),
                            topic: projectActivityRecordedTopic,
                            payload: envelope,
                            state: 'pending' as const,
                            retryCount: 0,
                            nextRetryAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                    )

                    return {
                        id: row.id,
                        createdAt: row.createdAt,
                        recipientUserIds: recipients,
                    } satisfies RecordActivityOutcome
                })
            )
        })
    }

    /**
     * One project's feed, newest first. `kinds`/`actorId`/`from`/`to` are
     * ANDed BEFORE pagination, so `total` counts the filtered set.
     */
    listEvents(filter: ActivityEventFilter) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const conditions = [
                    eq(projectActivityEvents.projectId, filter.projectId),
                ]
                if (filter.kinds !== undefined && filter.kinds.length > 0) {
                    conditions.push(
                        inArray(projectActivityEvents.kind, [...filter.kinds])
                    )
                }
                if (filter.actorId !== undefined) {
                    conditions.push(
                        eq(projectActivityEvents.actorId, filter.actorId)
                    )
                }
                if (filter.from !== undefined) {
                    conditions.push(
                        gte(projectActivityEvents.createdAt, filter.from)
                    )
                }
                if (filter.to !== undefined) {
                    conditions.push(
                        lte(projectActivityEvents.createdAt, filter.to)
                    )
                }
                const where = and(...conditions)
                const [totalRow, rows] = await Promise.all([
                    db
                        .select({ value: count() })
                        .from(projectActivityEvents)
                        .where(where),
                    db
                        .select()
                        .from(projectActivityEvents)
                        .where(where)
                        .orderBy(desc(projectActivityEvents.createdAt))
                        .limit(filter.pageSize)
                        .offset((filter.page - 1) * filter.pageSize),
                ])
                return { rows, total: totalRow[0]?.value ?? 0 }
            })
        })
    }

    /** One person's subscriptions, newest first; `projectId` optionally narrows. */
    listWatches(userId: string, projectId?: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const conditions = [eq(watchSubscriptions.userId, userId)]
                if (projectId !== undefined) {
                    conditions.push(eq(watchSubscriptions.projectId, projectId))
                }
                return await db
                    .select()
                    .from(watchSubscriptions)
                    .where(and(...conditions))
                    .orderBy(desc(watchSubscriptions.createdAt))
            })
        })
    }

    /** The caller's existing subscription to one thing, if any. */
    findWatch(
        userId: string,
        resourceKind: WatchSubscriptionRow['resourceKind'],
        resourceId: string
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(watchSubscriptions)
                    .where(
                        and(
                            eq(watchSubscriptions.userId, userId),
                            eq(watchSubscriptions.resourceKind, resourceKind),
                            eq(watchSubscriptions.resourceId, resourceId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    /**
     * Idempotent watch: the `(user, kind, resource)` unique index decides, so
     * watching twice returns the one existing row instead of conflicting.
     */
    upsertWatch(input: {
        readonly organizationId: string
        readonly userId: string
        readonly projectId: string
        readonly resourceKind: WatchSubscriptionRow['resourceKind']
        readonly resourceId: string
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .insert(watchSubscriptions)
                    .values({
                        id: randomUUID(),
                        organizationId: input.organizationId,
                        userId: input.userId,
                        projectId: input.projectId,
                        resourceKind: input.resourceKind,
                        resourceId: input.resourceId,
                        createdAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: [
                            watchSubscriptions.userId,
                            watchSubscriptions.resourceKind,
                            watchSubscriptions.resourceId,
                        ],
                        set: {
                            projectId: sql`excluded."project_id"`,
                            organizationId: sql`excluded."organization_id"`,
                        },
                    })
                    .returning()
                if (!row) {
                    throw new Error('watch upsert returned no row')
                }
                return row
            })
        })
    }

    /** Remove by triple. Absent is a no-op: unwatch is a desired-state write. */
    deleteWatch(
        userId: string,
        resourceKind: WatchSubscriptionRow['resourceKind'],
        resourceId: string
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                await db
                    .delete(watchSubscriptions)
                    .where(
                        and(
                            eq(watchSubscriptions.userId, userId),
                            eq(watchSubscriptions.resourceKind, resourceKind),
                            eq(watchSubscriptions.resourceId, resourceId)
                        )
                    )
            })
        })
    }
}

export type ActivityStoreShape = ActivityStoreImpl

/** Effect key = NestJS token. */
export class ActivityStore extends Context.Service<
    ActivityStore,
    ActivityStoreShape
>()('project/ActivityStore') {
    static readonly live: ActivityStoreShape = new ActivityStoreImpl()
}

export type { ProjectActivityEventRow }
