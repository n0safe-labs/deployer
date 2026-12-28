import { randomUUID } from 'node:crypto'

import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { databaseBranches } from '@deployer/schema/global/runtime/index'
import type {
    DatabaseBranchMode,
    DatabaseBranchStatus,
} from '@deployer/runtime-contracts/modules/database/branching'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

export type DatabaseBranchRow = typeof databaseBranches.$inferSelect
export type DatabaseBranchStoreShape = DatabaseBranchStoreImpl

export type DatabaseBranchPatch = {
    readonly sizeBytes?: number | null | undefined
    readonly lastError?: string | null | undefined
    readonly deletedAt?: Date | null | undefined
}

export type DatabaseBranchInsertInput = {
    readonly projectId: string
    readonly sourceDatabaseId: string
    readonly name: string
    readonly databaseName: string
    readonly mode: DatabaseBranchMode
    readonly status: DatabaseBranchStatus
    readonly sourceBackupExecutionId: string | null
    readonly pitrTargetAt: Date | null
    readonly expiresAt: Date | null
    readonly createdBy: string
    readonly metadata: Record<string, unknown> | null
}

export type DatabaseBranchListQuery = {
    readonly projectId?: string | undefined
    readonly sourceDatabaseId?: string | undefined
    readonly status?: DatabaseBranchStatus | undefined
    readonly includeDeleted: boolean
    readonly limit: number
}

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${
                        cause instanceof Error ? cause.message : String(cause)
                    }`,
                })
            )
        )
    )
}

/**
 * The branch rows. Drizzle only: status policy, name derivation and the
 * dump/restore live in the rules and the service. A transition is conditional
 * on the status the caller observed, so a torn-down row cannot be overwritten
 * by a restore that finishes a moment later.
 */
export class DatabaseBranchStoreImpl {
    insert(input: DatabaseBranchInsertInput) {
        return wrap(
            'Failed to create the database branch',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseBranches)
                            .values({
                                id: randomUUID(),
                                projectId: input.projectId,
                                sourceDatabaseId: input.sourceDatabaseId,
                                name: input.name,
                                databaseName: input.databaseName,
                                mode: input.mode,
                                status: input.status,
                                sourceBackupExecutionId:
                                    input.sourceBackupExecutionId,
                                pitrTargetAt: input.pitrTargetAt,
                                expiresAt: input.expiresAt,
                                sizeBytes: null,
                                lastError: null,
                                createdBy: input.createdBy,
                                metadata: input.metadata,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                            .returning()
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The database branch row was not created',
                        })
                    )
                }
                return row
            })
        )
    }

    findById(id: string) {
        return wrap(
            'Failed to read the database branch',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(databaseBranches)
                            .where(eq(databaseBranches.id, id))
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        )
    }

    findBySourceAndName(sourceDatabaseId: string, name: string) {
        return wrap(
            'Failed to read the database branch',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(databaseBranches)
                            .where(
                                and(
                                    eq(
                                        databaseBranches.sourceDatabaseId,
                                        sourceDatabaseId
                                    ),
                                    eq(databaseBranches.name, name),
                                    isNull(databaseBranches.deletedAt)
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        )
    }

    list(input: DatabaseBranchListQuery) {
        return wrap(
            'Failed to list database branches',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseBranches)
                            .where(
                                and(
                                    input.projectId === undefined
                                        ? undefined
                                        : eq(
                                              databaseBranches.projectId,
                                              input.projectId
                                          ),
                                    input.sourceDatabaseId === undefined
                                        ? undefined
                                        : eq(
                                              databaseBranches.sourceDatabaseId,
                                              input.sourceDatabaseId
                                          ),
                                    input.status === undefined
                                        ? undefined
                                        : eq(
                                              databaseBranches.status,
                                              input.status
                                          ),
                                    input.includeDeleted
                                        ? undefined
                                        : isNull(databaseBranches.deletedAt)
                                )
                            )
                            .orderBy(desc(databaseBranches.createdAt))
                            .limit(input.limit)
                        return rows
                    })
                )
            })
        )
    }

    /** Non-deleted branches, the number the per-source quota counts. */
    countActiveBySource(sourceDatabaseId: string) {
        return wrap(
            'Failed to count database branches',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: databaseBranches.id })
                            .from(databaseBranches)
                            .where(
                                and(
                                    eq(
                                        databaseBranches.sourceDatabaseId,
                                        sourceDatabaseId
                                    ),
                                    isNull(databaseBranches.deletedAt)
                                )
                            )
                        return rows.length
                    })
                )
            })
        )
    }

    /** Ready/expiring rows whose TTL has elapsed; the sweeper's whole input. */
    expireCandidates(now: Date, sourceDatabaseId?: string) {
        return wrap(
            'Failed to read expiring database branches',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseBranches)
                            .where(
                                and(
                                    inArray(databaseBranches.status, [
                                        'ready',
                                        'expiring',
                                    ]),
                                    lte(databaseBranches.expiresAt, now),
                                    isNull(databaseBranches.deletedAt),
                                    sourceDatabaseId === undefined
                                        ? undefined
                                        : eq(
                                              databaseBranches.sourceDatabaseId,
                                              sourceDatabaseId
                                          )
                                )
                            )
                            .orderBy(databaseBranches.expiresAt)
                            .limit(100)
                        return rows
                    })
                )
            })
        )
    }

    /** Preview teardown: exactly the rows whose metadata owner is this run. */
    listOwnedBy(owner: string, limit = 100) {
        return wrap(
            'Failed to read owned database branches',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(databaseBranches)
                            .where(
                                and(
                                    sql`${databaseBranches.metadata}->>'owner' = ${owner}`,
                                    isNull(databaseBranches.deletedAt)
                                )
                            )
                            .orderBy(desc(databaseBranches.createdAt))
                            .limit(limit)
                        return rows
                    })
                )
            })
        )
    }

    /**
     * Move a row only if it is still in the status the caller observed. A null
     * result means another writer won; the caller must re-read instead of
     * overwriting a newer state.
     */
    transition(
        id: string,
        from: DatabaseBranchStatus,
        to: DatabaseBranchStatus,
        patch: DatabaseBranchPatch = {}
    ) {
        return wrap(
            'Failed to update the database branch',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(databaseBranches)
                            .set({
                                status: to,
                                updatedAt: new Date(),
                                ...patch,
                            })
                            .where(
                                and(
                                    eq(databaseBranches.id, id),
                                    eq(databaseBranches.status, from)
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        )
    }

    /** Use only where the caller already owns the current state (owned teardown). */
    updateStatus(
        id: string,
        status: DatabaseBranchStatus,
        patch: DatabaseBranchPatch = {}
    ) {
        return wrap(
            'Failed to update the database branch',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseBranches)
                            .set({
                                status,
                                updatedAt: new Date(),
                                ...patch,
                            })
                            .where(eq(databaseBranches.id, id))
                            .returning()
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Database branch "${id}" was not found`,
                        })
                    )
                }
                return row
            })
        )
    }
}

export class DatabaseBranchStore extends Context.Service<
    DatabaseBranchStore,
    DatabaseBranchStoreShape
>()('runtime/DatabaseBranchStore') {
    static readonly live: DatabaseBranchStoreShape =
        new DatabaseBranchStoreImpl()
}
