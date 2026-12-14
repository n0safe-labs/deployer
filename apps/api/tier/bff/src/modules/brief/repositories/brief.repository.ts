import {
    and,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNull,
    lt,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { operatorBriefMarks } from '@deployer/schema/global/platform/operator-brief-mark'
import { attentionItems } from '@deployer/schema/global/platform/attention-item'
import { projectActivityEvents } from '@deployer/schema/global/project/project-activity'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    ActivityDeltaRecord,
    AttentionDeltaRecord,
    BriefMarkRecord,
    DeploymentDeltaRecord,
} from '../brief.model'

import type { BriefWindow } from '@deployer/bff-contracts/modules/brief'

/**
 * The brief's store: the mark, and one bounded read per section source.
 *
 * ── WHY ACTIVITY IS READ HERE, DIRECTLY ─────────────────────────────────────
 * `project_activity_events` rows are read through `DatabasePort` — this is a
 * BFF read model over the shared global tables, the same reads
 * `platform-metrics` makes over `deployments`. Fanning out to the project
 * service's client per project would be slower and would scope the brief to
 * the service's own pagination; the feed rows already carry the stored
 * `href`/`detail` a delta renders, and the caller is the authenticated
 * operator whose mark keys the window. No other service's client is read
 * per project for this surface.
 *
 * ── WHY EVERY SECTION IS `count(*)` + LIMITED ROWS ──────────────────────────
 * The contract promises an exact `total` beside a capped `items` page. Both
 * queries share one predicate (the half-open window), so the count and the
 * page can never disagree about what was counted.
 *
 * ── WHY FAULTS EXCLUDE PER-USER ROWS ────────────────────────────────────────
 * `attention_items.user_id` set is one person's snooze/dismiss override, not
 * a platform condition. A fault delta is a platform fact, so the shared rows
 * (`user_id IS NULL`) are the whole vocabulary — personal rows would leak
 * another operator's quiet state into this brief.
 */

export type BriefActivityQuery = {
    readonly kinds: readonly string[]
    readonly window: BriefWindow
    readonly limit: number
}

export type BriefFaultsResult = {
    readonly newItems: readonly AttentionDeltaRecord[]
    readonly resolvedItems: readonly AttentionDeltaRecord[]
    readonly newTotal: number
    readonly resolvedTotal: number
}

export type BriefRepositoryShape = {
    /** The caller's mark, or null on a first visit. */
    readonly findMark: (
        userId: string
    ) => Effect.Effect<BriefMarkRecord | null, StorageFailure, DatabasePort>
    /** The only writer of the mark: upsert at the given server timestamp. */
    readonly upsertMark: (
        userId: string,
        seenAt: Date
    ) => Effect.Effect<BriefMarkRecord, StorageFailure, DatabasePort>
    /** Terminal deployments completed (or terminally updated) in the window. */
    readonly listDeployments: (
        window: BriefWindow,
        limit: number
    ) => Effect.Effect<
        {
            readonly items: readonly DeploymentDeltaRecord[]
            readonly total: number
        },
        StorageFailure,
        DatabasePort
    >
    /** Activity rows of the given kinds in the window, newest first. */
    readonly listActivity: (input: BriefActivityQuery) => Effect.Effect<
        {
            readonly items: readonly ActivityDeltaRecord[]
            readonly total: number
        },
        StorageFailure,
        DatabasePort
    >
    /** Shared faults newly seen and newly resolved in the window. */
    readonly listFaults: (
        window: BriefWindow,
        limit: number
    ) => Effect.Effect<BriefFaultsResult, StorageFailure, DatabasePort>
}

function toWindowDates(window: BriefWindow): { from: Date; to: Date } {
    return { from: new Date(window.from), to: new Date(window.to) }
}

export class BriefRepository extends Context.Service<
    BriefRepository,
    BriefRepositoryShape
>()('bff/BriefRepository') {
    static readonly live = class BriefRepositoryImpl implements BriefRepositoryShape {
        findMark(userId: string): ReturnType<BriefRepositoryShape['findMark']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(operatorBriefMarks)
                        .where(eq(operatorBriefMarks.userId, userId))
                        .limit(1)
                    return row === undefined
                        ? null
                        : {
                              userId: row.userId,
                              lastSeenAt: row.lastSeenAt.toISOString(),
                              updatedAt: row.updatedAt.toISOString(),
                          }
                })
            })
        }

        upsertMark(
            userId: string,
            seenAt: Date
        ): ReturnType<BriefRepositoryShape['upsertMark']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(operatorBriefMarks)
                        .values({
                            userId,
                            lastSeenAt: seenAt,
                            updatedAt: seenAt,
                        })
                        .onConflictDoUpdate({
                            target: operatorBriefMarks.userId,
                            set: { lastSeenAt: seenAt, updatedAt: seenAt },
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'operator brief mark upsert returned no row'
                        )
                    }
                    return {
                        userId: row.userId,
                        lastSeenAt: row.lastSeenAt.toISOString(),
                        updatedAt: row.updatedAt.toISOString(),
                    }
                })
            })
        }

        listDeployments(
            window: BriefWindow,
            limit: number
        ): ReturnType<BriefRepositoryShape['listDeployments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const { from, to } = toWindowDates(window)
                    const condition = or(
                        and(
                            gte(deployments.deployCompletedAt, from),
                            lt(deployments.deployCompletedAt, to)
                        ),
                        and(
                            gte(deployments.updatedAt, from),
                            lt(deployments.updatedAt, to),
                            inArray(deployments.status, [
                                'success',
                                'failed',
                                'cancelled',
                            ])
                        )
                    )
                    const rows = await db
                        .select({
                            id: deployments.id,
                            containerName: deployments.containerName,
                            environment: deployments.environment,
                            status: deployments.status,
                            deployCompletedAt: deployments.deployCompletedAt,
                            updatedAt: deployments.updatedAt,
                        })
                        .from(deployments)
                        .where(condition)
                        .orderBy(
                            desc(
                                sql`coalesce(${deployments.deployCompletedAt}, ${deployments.updatedAt})`
                            )
                        )
                        .limit(limit)
                    const [totalRow] = await db
                        .select({ value: count() })
                        .from(deployments)
                        .where(condition)
                    return {
                        items: rows.map((row) => ({
                            id: row.id,
                            containerName: row.containerName,
                            environment: row.environment,
                            status: row.status,
                            deployCompletedAt:
                                row.deployCompletedAt?.toISOString() ?? null,
                            updatedAt: row.updatedAt.toISOString(),
                        })),
                        total: totalRow?.value ?? 0,
                    }
                })
            })
        }

        listActivity(
            input: BriefActivityQuery
        ): ReturnType<BriefRepositoryShape['listActivity']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const { from, to } = toWindowDates(input.window)
                    const condition = and(
                        inArray(projectActivityEvents.kind, [...input.kinds]),
                        gte(projectActivityEvents.createdAt, from),
                        lt(projectActivityEvents.createdAt, to)
                    )
                    const rows = await db
                        .select({
                            id: projectActivityEvents.id,
                            kind: projectActivityEvents.kind,
                            projectId: projectActivityEvents.projectId,
                            resourceLabel: projectActivityEvents.resourceLabel,
                            href: projectActivityEvents.href,
                            detail: projectActivityEvents.detail,
                            actorId: projectActivityEvents.actorId,
                            createdAt: projectActivityEvents.createdAt,
                        })
                        .from(projectActivityEvents)
                        .where(condition)
                        .orderBy(desc(projectActivityEvents.createdAt))
                        .limit(input.limit)
                    const [totalRow] = await db
                        .select({ value: count() })
                        .from(projectActivityEvents)
                        .where(condition)
                    return {
                        items: rows.map((row) => ({
                            id: row.id,
                            kind: row.kind,
                            projectId: row.projectId,
                            resourceLabel: row.resourceLabel,
                            href: row.href,
                            detail: row.detail,
                            actorId: row.actorId,
                            createdAt: row.createdAt.toISOString(),
                        })),
                        total: totalRow?.value ?? 0,
                    }
                })
            })
        }

        listFaults(
            window: BriefWindow,
            limit: number
        ): ReturnType<BriefRepositoryShape['listFaults']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const { from, to } = toWindowDates(window)
                    const shared = isNull(attentionItems.userId)
                    const newCondition = and(
                        shared,
                        gte(attentionItems.firstSeenAt, from),
                        lt(attentionItems.firstSeenAt, to)
                    )
                    const resolvedCondition = and(
                        shared,
                        gte(attentionItems.resolvedAt, from),
                        lt(attentionItems.resolvedAt, to)
                    )
                    const fields = {
                        id: attentionItems.id,
                        kind: attentionItems.kind,
                        severity: attentionItems.severity,
                        title: attentionItems.title,
                        detail: attentionItems.detail,
                        href: attentionItems.href,
                        firstSeenAt: attentionItems.firstSeenAt,
                        resolvedAt: attentionItems.resolvedAt,
                    }
                    const toRecord = (row: {
                        id: string
                        kind: string
                        severity: string
                        title: string
                        detail: string
                        href: string
                        firstSeenAt: Date
                        resolvedAt: Date | null
                    }): AttentionDeltaRecord => ({
                        id: row.id,
                        kind: row.kind,
                        severity: row.severity,
                        title: row.title,
                        detail: row.detail,
                        href: row.href,
                        firstSeenAt: row.firstSeenAt.toISOString(),
                        resolvedAt: row.resolvedAt?.toISOString() ?? null,
                    })
                    const [
                        newRows,
                        resolvedRows,
                        newTotalRow,
                        resolvedTotalRow,
                    ] = await Promise.all([
                        db
                            .select(fields)
                            .from(attentionItems)
                            .where(newCondition)
                            .orderBy(desc(attentionItems.firstSeenAt))
                            .limit(limit),
                        db
                            .select(fields)
                            .from(attentionItems)
                            .where(resolvedCondition)
                            .orderBy(desc(attentionItems.resolvedAt))
                            .limit(limit),
                        db
                            .select({ value: count() })
                            .from(attentionItems)
                            .where(newCondition),
                        db
                            .select({ value: count() })
                            .from(attentionItems)
                            .where(resolvedCondition),
                    ])
                    return {
                        newItems: newRows.map(toRecord),
                        resolvedItems: resolvedRows.map(toRecord),
                        newTotal: newTotalRow?.[0]?.value ?? 0,
                        resolvedTotal: resolvedTotalRow?.[0]?.value ?? 0,
                    }
                })
            })
        }
    }
}
