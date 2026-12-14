import { and, asc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    InboxPostmortemActionPriority,
    InboxPostmortemActionStatus,
    InboxPostmortemStatus,
    InboxPostmortemTimelineEntry,
} from '@deployer/bff-contracts'
import {
    incidentPostmortemActions,
    incidentPostmortems,
} from '@deployer/schema/global/platform/incident-postmortem'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    PostmortemActionRecord,
    PostmortemRecord,
} from '../incident-postmortem/incident-postmortem.model'

/**
 * The postmortem store.
 *
 * `incident_id` is the public incident id (`<resourceKey>@<openedAt ms>`), not a
 * ledger row: an incident is a generation folded from one row per channel, so no
 * single row can be referenced. The unique index on `incident_id` is the "one
 * document per incident" rule, and the resource key is stored beside it for the
 * read that wants to relate a document to a service without parsing the id.
 *
 * Every update names the `row_version` it read; a mismatch answers `null` and the
 * service turns that into a conflict instead of silently overwriting a colleague's
 * save.
 */

/** The columns one document write may set. Lifecycle columns are added by the method. */
export type PostmortemPatch = {
    readonly title?: string
    readonly summary?: string
    readonly rootCause?: string
    readonly impact?: string
    readonly detection?: string
    readonly contributingFactors?: readonly string[]
    readonly lessons?: readonly string[]
    readonly timeline?: readonly InboxPostmortemTimelineEntry[]
    readonly status?: InboxPostmortemStatus
    readonly approvedBy?: string | null
    readonly approvedAt?: Date | null
    readonly publishedAt?: Date | null
    readonly updatedBy?: string | null
}

/** The fields a draft insert needs. */
export type NewPostmortemRecord = {
    readonly incidentId: string
    readonly resourceKey: string
    readonly organizationId?: string | null
    readonly title: string
    readonly summary?: string
    readonly rootCause?: string
    readonly impact?: string
    readonly detection?: string
    readonly contributingFactors?: readonly string[]
    readonly lessons?: readonly string[]
    readonly timeline?: readonly InboxPostmortemTimelineEntry[]
    readonly createdBy: string | null
}

/** The fields one action insert needs. */
export type NewPostmortemAction = {
    readonly postmortemId: string
    readonly position?: number
    readonly title: string
    readonly description?: string
    readonly ownerUserId?: string | null
    readonly ownerLabel?: string | null
    readonly priority?: InboxPostmortemActionPriority
    readonly dueAt?: Date | null
    readonly createdBy: string | null
}

/** The fields one action update may set. */
export type PostmortemActionPatch = {
    readonly position?: number
    readonly title?: string
    readonly description?: string
    readonly ownerUserId?: string | null
    readonly ownerLabel?: string | null
    readonly priority?: InboxPostmortemActionPriority
    readonly status?: InboxPostmortemActionStatus
    readonly dueAt?: Date | null
    readonly completedAt?: Date | null
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toRecord = (
    row: typeof incidentPostmortems.$inferSelect
): PostmortemRecord => ({
    id: row.id,
    incidentId: row.incidentId,
    resourceKey: row.resourceKey,
    status: row.status,
    title: row.title,
    summary: row.summary,
    rootCause: row.rootCause,
    impact: row.impact,
    detection: row.detection,
    contributingFactors: row.contributingFactors,
    lessons: row.lessons,
    timeline: row.timeline,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    approvedBy: row.approvedBy,
    approvedAt: iso(row.approvedAt),
    publishedAt: iso(row.publishedAt),
    rowVersion: row.rowVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toActionRecord = (
    row: typeof incidentPostmortemActions.$inferSelect
): PostmortemActionRecord => ({
    id: row.id,
    postmortemId: row.postmortemId,
    position: row.position,
    title: row.title,
    description: row.description,
    ownerUserId: row.ownerUserId,
    ownerLabel: row.ownerLabel,
    priority: row.priority,
    status: row.status,
    dueAt: iso(row.dueAt),
    completedAt: iso(row.completedAt),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

export type IncidentPostmortemRepositoryShape = {
    readonly findByIncidentId: (
        incidentId: string
    ) => Effect.Effect<PostmortemRecord | null, unknown, DatabasePort>
    readonly insert: (
        input: NewPostmortemRecord
    ) => Effect.Effect<PostmortemRecord, unknown, DatabasePort>
    /** Answers `null` when the stored version differs from `expectedRowVersion`. */
    readonly update: (
        id: string,
        patch: PostmortemPatch,
        expectedRowVersion: number
    ) => Effect.Effect<PostmortemRecord | null, unknown, DatabasePort>
    readonly listActions: (
        postmortemId: string
    ) => Effect.Effect<PostmortemActionRecord[], unknown, DatabasePort>
    readonly insertAction: (
        input: NewPostmortemAction
    ) => Effect.Effect<PostmortemActionRecord, unknown, DatabasePort>
    readonly updateAction: (
        postmortemId: string,
        actionId: string,
        patch: PostmortemActionPatch
    ) => Effect.Effect<PostmortemActionRecord | null, unknown, DatabasePort>
    readonly deleteAction: (
        postmortemId: string,
        actionId: string
    ) => Effect.Effect<boolean, unknown, DatabasePort>
}

export class IncidentPostmortemRepository extends Context.Service<
    IncidentPostmortemRepository,
    IncidentPostmortemRepositoryShape
>()('bff/IncidentPostmortemRepository') {
    static readonly live = class IncidentPostmortemRepositoryImpl implements IncidentPostmortemRepositoryShape {
        findByIncidentId(
            incidentId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['findByIncidentId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(incidentPostmortems)
                        .where(eq(incidentPostmortems.incidentId, incidentId))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        insert(
            input: NewPostmortemRecord
        ): ReturnType<IncidentPostmortemRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .insert(incidentPostmortems)
                        .values({
                            incidentId: input.incidentId,
                            resourceKey: input.resourceKey,
                            organizationId: input.organizationId ?? null,
                            title: input.title,
                            summary: input.summary ?? null,
                            rootCause: input.rootCause ?? null,
                            impact: input.impact ?? null,
                            detection: input.detection ?? null,
                            contributingFactors: [
                                ...(input.contributingFactors ?? []),
                            ],
                            lessons: [...(input.lessons ?? [])],
                            timeline: [...(input.timeline ?? [])],
                            createdBy: input.createdBy,
                            updatedBy: input.createdBy,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error('postmortem insert returned no row')
                    }
                    return toRecord(row)
                })
            })
        }

        update(
            id: string,
            patch: PostmortemPatch,
            expectedRowVersion: number
        ): ReturnType<IncidentPostmortemRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .update(incidentPostmortems)
                        .set({
                            title: patch.title,
                            summary: patch.summary,
                            rootCause: patch.rootCause,
                            impact: patch.impact,
                            detection: patch.detection,
                            contributingFactors:
                                patch.contributingFactors === undefined
                                    ? undefined
                                    : [...patch.contributingFactors],
                            lessons:
                                patch.lessons === undefined
                                    ? undefined
                                    : [...patch.lessons],
                            timeline:
                                patch.timeline === undefined
                                    ? undefined
                                    : [...patch.timeline],
                            status: patch.status,
                            approvedBy: patch.approvedBy,
                            approvedAt: patch.approvedAt,
                            publishedAt: patch.publishedAt,
                            updatedBy: patch.updatedBy,
                            rowVersion: sql`${incidentPostmortems.rowVersion} + 1`,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(incidentPostmortems.id, id),
                                eq(
                                    incidentPostmortems.rowVersion,
                                    expectedRowVersion
                                )
                            )
                        )
                        .returning()
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        listActions(
            postmortemId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['listActions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select()
                        .from(incidentPostmortemActions)
                        .where(
                            eq(
                                incidentPostmortemActions.postmortemId,
                                postmortemId
                            )
                        )
                        .orderBy(
                            asc(incidentPostmortemActions.position),
                            asc(incidentPostmortemActions.createdAt)
                        )
                    return rows.map(toActionRecord)
                })
            })
        }

        insertAction(
            input: NewPostmortemAction
        ): ReturnType<IncidentPostmortemRepositoryShape['insertAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .insert(incidentPostmortemActions)
                        .values({
                            postmortemId: input.postmortemId,
                            position: input.position ?? 0,
                            title: input.title,
                            description: input.description ?? null,
                            ownerUserId: input.ownerUserId ?? null,
                            ownerLabel: input.ownerLabel ?? null,
                            priority: input.priority ?? 'medium',
                            dueAt: input.dueAt ?? null,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error('action insert returned no row')
                    }
                    return toActionRecord(row)
                })
            })
        }

        updateAction(
            postmortemId: string,
            actionId: string,
            patch: PostmortemActionPatch
        ): ReturnType<IncidentPostmortemRepositoryShape['updateAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .update(incidentPostmortemActions)
                        .set({
                            position: patch.position,
                            title: patch.title,
                            description: patch.description,
                            ownerUserId: patch.ownerUserId,
                            ownerLabel: patch.ownerLabel,
                            priority: patch.priority,
                            status: patch.status,
                            dueAt: patch.dueAt,
                            completedAt: patch.completedAt,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(incidentPostmortemActions.id, actionId),
                                eq(
                                    incidentPostmortemActions.postmortemId,
                                    postmortemId
                                )
                            )
                        )
                        .returning()
                    return row === undefined ? null : toActionRecord(row)
                })
            })
        }

        deleteAction(
            postmortemId: string,
            actionId: string
        ): ReturnType<IncidentPostmortemRepositoryShape['deleteAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .delete(incidentPostmortemActions)
                        .where(
                            and(
                                eq(incidentPostmortemActions.id, actionId),
                                eq(
                                    incidentPostmortemActions.postmortemId,
                                    postmortemId
                                )
                            )
                        )
                        .returning({
                            id: incidentPostmortemActions.id,
                        })
                    return rows.length > 0
                })
            })
        }
    }
}
