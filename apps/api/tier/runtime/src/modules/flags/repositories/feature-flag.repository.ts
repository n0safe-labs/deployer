import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    FeatureFlagEventAction,
    FeatureFlagKind,
    FeatureFlagScopeKind,
    FeatureFlagValue,
} from '@deployer/runtime-contracts'
import {
    featureFlagEvents,
    featureFlags,
    type FeatureFlagEventRow,
    type FeatureFlagRow,
} from '@deployer/schema/global/platform/feature-flag'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    toFeatureFlagSnapshot,
    type FeatureFlagEventRecord,
    type FeatureFlagRecord,
} from '../feature-flag.model'

/**
 * The feature-flag store.
 *
 * ── WHY EVERY QUERY STARTS WITH THE TENANT ──────────────────────────────────
 * A foreign id reads as not-found and a foreign key is never listed. Writes load
 * the row through the same scoped read first, so the service's not-found answer
 * is the repository's, not a second guess.
 *
 * ── WHY CREATE/UPDATE/DELETE ARE ONE TRANSACTION ────────────────────────────
 * The flag row and its audit event are one fact: an event without the write (or
 * the reverse) is an audit trail that lies. The event insert shares the flag's
 * transaction. A stale version returns `null` without writing an event.
 *
 * ── WHY `flag_id` ON THE EVENT IS A PLAIN UUID ──────────────────────────────
 * The table's doc explains it: a foreign key with CASCADE would erase the
 * `deleted` event, and SET NULL would lose the lookup key. The historical id is
 * the association.
 */

export type FeatureFlagFilter = {
    readonly scopeKind?: FeatureFlagScopeKind | undefined
    readonly projectId?: string | undefined
    readonly environmentId?: string | undefined
    readonly serviceId?: string | undefined
}

export type NewFeatureFlagRecord = {
    readonly key: string
    readonly name: string
    readonly description: string
    readonly kind: FeatureFlagKind
    readonly value: FeatureFlagValue
    readonly enabled: boolean
    readonly scopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly priority: number
    readonly rolloutPercentage: number
    readonly createdBy: string | null
}

export type FeatureFlagPatch = {
    readonly name?: string
    readonly description?: string
    readonly kind?: FeatureFlagKind
    readonly value?: FeatureFlagValue
    readonly enabled?: boolean
    readonly scopeKind?: FeatureFlagScopeKind
    readonly scopeRef?: string
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly priority?: number
    readonly rolloutPercentage?: number
    readonly updatedBy?: string | null
}

export type FeatureFlagEventAppend = {
    readonly action: FeatureFlagEventAction
    readonly actorId: string
    readonly note: string
}

export type FeatureFlagRepositoryShape = {
    readonly list: (
        filter: FeatureFlagFilter
    ) => Effect.Effect<
        readonly FeatureFlagRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<FeatureFlagRecord | null, StorageFailure, DatabasePort>
    readonly findByKey: (
        key: string
    ) => Effect.Effect<
        readonly FeatureFlagRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findByScope: (
        key: string,
        scopeKind: FeatureFlagScopeKind,
        scopeRef: string
    ) => Effect.Effect<FeatureFlagRecord | null, StorageFailure, DatabasePort>
    readonly insert: (
        input: NewFeatureFlagRecord,
        event: FeatureFlagEventAppend
    ) => Effect.Effect<FeatureFlagRecord, StorageFailure, DatabasePort>
    /** Answers `null` when the stored version differs from `expectedRowVersion`. */
    readonly update: (
        id: string,
        patch: FeatureFlagPatch,
        expectedRowVersion: number,
        event: FeatureFlagEventAppend
    ) => Effect.Effect<FeatureFlagRecord | null, StorageFailure, DatabasePort>
    /** Answers `false` when the row is gone or the version is stale. */
    readonly remove: (
        id: string,
        expectedRowVersion: number,
        event: FeatureFlagEventAppend
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly listEvents: (
        flagId: string
    ) => Effect.Effect<
        readonly FeatureFlagEventRecord[],
        StorageFailure,
        DatabasePort
    >
}

const toRecord = (row: FeatureFlagRow): FeatureFlagRecord => ({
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

const toEventRecord = (row: FeatureFlagEventRow): FeatureFlagEventRecord => ({
    id: row.id,
    flagId: row.flagId,
    action: row.action,
    actorId: row.actorId,
    before: row.before,
    after: row.after,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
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

export class FeatureFlagRepository extends Context.Service<
    FeatureFlagRepository,
    FeatureFlagRepositoryShape
>()('runtime/FeatureFlagRepository') {
    static readonly live = class FeatureFlagRepositoryImpl implements FeatureFlagRepositoryShape {
        list(
            filter: FeatureFlagFilter
        ): ReturnType<FeatureFlagRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const clauses = [
                            eq(featureFlags.organizationId, organizationId),
                            ...(filter.scopeKind === undefined
                                ? []
                                : [
                                      eq(
                                          featureFlags.scopeKind,
                                          filter.scopeKind
                                      ),
                                  ]),
                            ...(filter.projectId === undefined
                                ? []
                                : [eq(featureFlags.projectId, filter.projectId)]),
                            ...(filter.environmentId === undefined
                                ? []
                                : [
                                      eq(
                                          featureFlags.environmentId,
                                          filter.environmentId
                                      ),
                                  ]),
                            ...(filter.serviceId === undefined
                                ? []
                                : [eq(featureFlags.serviceId, filter.serviceId)]),
                        ]
                        const rows = yield* db
                            .select()
                            .from(featureFlags)
                            .where(and(...clauses))
                            .orderBy(
                                asc(featureFlags.key),
                                asc(featureFlags.scopeKind),
                                desc(featureFlags.priority),
                                asc(featureFlags.id)
                            )
                        return rows.map(toRecord)
                    })
                )
            })
        }

        findById(
            id: string
        ): ReturnType<FeatureFlagRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(featureFlags)
                            .where(
                                and(
                                    eq(featureFlags.id, id),
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        findByKey(
            key: string
        ): ReturnType<FeatureFlagRepositoryShape['findByKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(featureFlags)
                            .where(
                                and(
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    ),
                                    eq(featureFlags.key, key)
                                )
                            )
                        return rows.map(toRecord)
                    })
                )
            })
        }

        findByScope(
            key: string,
            scopeKind: FeatureFlagScopeKind,
            scopeRef: string
        ): ReturnType<FeatureFlagRepositoryShape['findByScope']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(featureFlags)
                            .where(
                                and(
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    ),
                                    eq(featureFlags.key, key),
                                    eq(featureFlags.scopeKind, scopeKind),
                                    eq(featureFlags.scopeRef, scopeRef)
                                )
                            )
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        insert(
            input: NewFeatureFlagRecord,
            event: FeatureFlagEventAppend
        ): ReturnType<FeatureFlagRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [row] = yield* tx
                            .insert(featureFlags)
                            .values({
                                organizationId,
                                key: input.key,
                                name: input.name,
                                description: input.description,
                                kind: input.kind,
                                value: input.value,
                                enabled: input.enabled,
                                scopeKind: input.scopeKind,
                                scopeRef: input.scopeRef,
                                projectId: input.projectId,
                                environmentId: input.environmentId,
                                serviceId: input.serviceId,
                                priority: input.priority,
                                rolloutPercentage: input.rolloutPercentage,
                                createdBy: input.createdBy,
                                updatedBy: input.createdBy,
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* new StorageFailure({
                                cause: new Error(
                                    'feature flag insert returned no row'
                                ),
                            })
                        }
                        const record = toRecord(row)
                        yield* tx.insert(featureFlagEvents).values({
                            flagId: row.id,
                            organizationId,
                            action: event.action,
                            actorId: event.actorId,
                            before: null,
                            after: toFeatureFlagSnapshot(record),
                            note: event.note,
                        })
                        return record
                    })
                )
            })
        }

        update(
            id: string,
            patch: FeatureFlagPatch,
            expectedRowVersion: number,
            event: FeatureFlagEventAppend
        ): ReturnType<FeatureFlagRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [current] = yield* tx
                            .select()
                            .from(featureFlags)
                            .where(
                                and(
                                    eq(featureFlags.id, id),
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                        if (current === undefined) return null
                        const [row] = yield* tx
                            .update(featureFlags)
                            .set({
                                ...patchColumns(patch),
                                rowVersion: sql`${featureFlags.rowVersion} + 1`,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(featureFlags.id, id),
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        featureFlags.rowVersion,
                                        expectedRowVersion
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) return null
                        const record = toRecord(row)
                        yield* tx.insert(featureFlagEvents).values({
                            flagId: row.id,
                            organizationId,
                            action: event.action,
                            actorId: event.actorId,
                            before: toFeatureFlagSnapshot(toRecord(current)),
                            after: toFeatureFlagSnapshot(record),
                            note: event.note,
                        })
                        return record
                    })
                )
            })
        }

        remove(
            id: string,
            expectedRowVersion: number,
            event: FeatureFlagEventAppend
        ): ReturnType<FeatureFlagRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [current] = yield* tx
                            .select()
                            .from(featureFlags)
                            .where(
                                and(
                                    eq(featureFlags.id, id),
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                        if (current === undefined) return false
                        const deleted = yield* tx
                            .delete(featureFlags)
                            .where(
                                and(
                                    eq(featureFlags.id, id),
                                    eq(
                                        featureFlags.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        featureFlags.rowVersion,
                                        expectedRowVersion
                                    )
                                )
                            )
                            .returning({ id: featureFlags.id })
                        if (deleted.length === 0) return false
                        yield* tx.insert(featureFlagEvents).values({
                            flagId: id,
                            organizationId,
                            action: event.action,
                            actorId: event.actorId,
                            before: toFeatureFlagSnapshot(toRecord(current)),
                            after: null,
                            note: event.note,
                        })
                        return true
                    })
                )
            })
        }

        listEvents(
            flagId: string
        ): ReturnType<FeatureFlagRepositoryShape['listEvents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(featureFlagEvents)
                            .where(
                                and(
                                    eq(
                                        featureFlagEvents.organizationId,
                                        organizationId
                                    ),
                                    eq(featureFlagEvents.flagId, flagId)
                                )
                            )
                            .orderBy(
                                desc(featureFlagEvents.createdAt),
                                desc(featureFlagEvents.id)
                            )
                        return rows.map(toEventRecord)
                    })
                )
            })
        }
    }
}
