import { and, asc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityPostmortemActionDeleteInput,
    IdentityPostmortemActionDeleteOutput,
    IdentityPostmortemActionInsertInput,
    IdentityPostmortemActionRecord,
    IdentityPostmortemActionUpdateInput,
    IdentityPostmortemInsertInput,
    IdentityPostmortemListActionsOutput,
    IdentityPostmortemRecord,
    IdentityPostmortemUpdateInput,
} from '@deployer/identity-contracts'
import {
    incidentPostmortemActions,
    incidentPostmortems,
} from '@deployer/schema/global/platform/incident-postmortem'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toRecord = (
    row: typeof incidentPostmortems.$inferSelect
): IdentityPostmortemRecord => ({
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
): IdentityPostmortemActionRecord => ({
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
    readonly findByIncidentId: (input: {
        readonly incidentId: string
    }) => Effect.Effect<
        IdentityPostmortemRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly insert: (
        input: IdentityPostmortemInsertInput
    ) => Effect.Effect<
        IdentityPostmortemRecord,
        StorageFailure,
        DatabasePort
    >
    /** Answers `null` when the stored version differs from `expectedRowVersion`. */
    readonly update: (
        input: IdentityPostmortemUpdateInput
    ) => Effect.Effect<
        IdentityPostmortemRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listActions: (input: {
        readonly postmortemId: string
    }) => Effect.Effect<
        IdentityPostmortemListActionsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly insertAction: (
        input: IdentityPostmortemActionInsertInput
    ) => Effect.Effect<
        IdentityPostmortemActionRecord,
        StorageFailure,
        DatabasePort
    >
    readonly updateAction: (
        input: IdentityPostmortemActionUpdateInput
    ) => Effect.Effect<
        IdentityPostmortemActionRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly deleteAction: (
        input: IdentityPostmortemActionDeleteInput
    ) => Effect.Effect<
        IdentityPostmortemActionDeleteOutput,
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the `incident_postmortems` and `incident_postmortem_actions` rows. */
export class IncidentPostmortemRepository extends Context.Service<
    IncidentPostmortemRepository,
    IncidentPostmortemRepositoryShape
>()('identity/IncidentPostmortemRepository') {
    static readonly live = class IncidentPostmortemRepositoryImpl implements IncidentPostmortemRepositoryShape {
        findByIncidentId(
            input: { readonly incidentId: string }
        ): ReturnType<IncidentPostmortemRepositoryShape['findByIncidentId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(incidentPostmortems)
                            .where(
                                eq(
                                    incidentPostmortems.incidentId,
                                    input.incidentId
                                )
                            )
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        insert(
            input: IdentityPostmortemInsertInput
        ): ReturnType<IncidentPostmortemRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'postmortem insert returned no row'
                                    ),
                                })
                            )
                        }
                        return toRecord(row)
                    })
                )
            })
        }

        update(
            input: IdentityPostmortemUpdateInput
        ): ReturnType<IncidentPostmortemRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const { patch } = input
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                                    eq(incidentPostmortems.id, input.id),
                                    eq(
                                        incidentPostmortems.rowVersion,
                                        input.expectedRowVersion
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        listActions(input: {
            readonly postmortemId: string
        }): ReturnType<IncidentPostmortemRepositoryShape['listActions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(incidentPostmortemActions)
                            .where(
                                eq(
                                    incidentPostmortemActions.postmortemId,
                                    input.postmortemId
                                )
                            )
                            .orderBy(
                                asc(incidentPostmortemActions.position),
                                asc(incidentPostmortemActions.createdAt)
                            )
                        return { actions: rows.map(toActionRecord) }
                    })
                )
            })
        }

        insertAction(
            input: IdentityPostmortemActionInsertInput
        ): ReturnType<IncidentPostmortemRepositoryShape['insertAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'action insert returned no row'
                                    ),
                                })
                            )
                        }
                        return toActionRecord(row)
                    })
                )
            })
        }

        updateAction(
            input: IdentityPostmortemActionUpdateInput
        ): ReturnType<IncidentPostmortemRepositoryShape['updateAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const { patch } = input
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                                    eq(
                                        incidentPostmortemActions.id,
                                        input.actionId
                                    ),
                                    eq(
                                        incidentPostmortemActions.postmortemId,
                                        input.postmortemId
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toActionRecord(row)
                    })
                )
            })
        }

        deleteAction(
            input: IdentityPostmortemActionDeleteInput
        ): ReturnType<IncidentPostmortemRepositoryShape['deleteAction']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(incidentPostmortemActions)
                            .where(
                                and(
                                    eq(
                                        incidentPostmortemActions.id,
                                        input.actionId
                                    ),
                                    eq(
                                        incidentPostmortemActions.postmortemId,
                                        input.postmortemId
                                    )
                                )
                            )
                            .returning({
                                id: incidentPostmortemActions.id,
                            })
                        return { deleted: rows.length > 0 }
                    })
                )
            })
        }
    }
}
