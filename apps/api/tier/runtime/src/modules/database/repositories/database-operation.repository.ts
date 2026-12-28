import { randomUUID } from 'node:crypto'

import { and, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { databaseOperations } from '@deployer/schema/global/runtime/database-operation'
import {
    databaseOperationErrorCodeSchema,
    type DatabaseOperation,
    type DatabaseOperationErrorCode,
    type DatabaseOperationKind,
} from '@deployer/runtime-contracts'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'

type OperationRow = typeof databaseOperations.$inferSelect

export type DatabaseOperationStoreShape = DatabaseOperationStoreImpl

/** The columns every read returns. The confirmation hash is never one of them. */
const operationColumns = {
    id: databaseOperations.id,
    projectId: databaseOperations.projectId,
    databaseId: databaseOperations.databaseId,
    serviceId: databaseOperations.serviceId,
    databaseName: databaseOperations.databaseName,
    kind: databaseOperations.kind,
    status: databaseOperations.status,
    actor: databaseOperations.actor,
    idempotencyKey: databaseOperations.idempotencyKey,
    attempt: databaseOperations.attempt,
    confirmationExpiresAt: databaseOperations.confirmationExpiresAt,
    params: databaseOperations.params,
    result: databaseOperations.result,
    errorCode: databaseOperations.errorCode,
    error: databaseOperations.error,
    startedAt: databaseOperations.startedAt,
    finishedAt: databaseOperations.finishedAt,
    createdAt: databaseOperations.createdAt,
    updatedAt: databaseOperations.updatedAt,
}

function toErrorCode(value: string | null): DatabaseOperationErrorCode | null {
    if (value === null) return null
    const parsed = databaseOperationErrorCodeSchema.safeParse(value)
    // A row written by an older/newer build keeps its sentence even when the
    // client has no label for the code; the code is the extra, not the truth.
    return parsed.success ? parsed.data : null
}

export function toDatabaseOperation(
    row: Pick<OperationRow, keyof typeof operationColumns>
): DatabaseOperation {
    return {
        id: row.id,
        databaseId: row.databaseId,
        databaseName: row.databaseName,
        kind: row.kind,
        status: row.status,
        actor: row.actor,
        attempt: row.attempt,
        params: row.params ?? null,
        result: row.result ?? null,
        errorCode: toErrorCode(row.errorCode),
        error: row.error,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        createdAt: row.createdAt,
    }
}

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
                })
            )
        )
    )
}

export class DatabaseOperationStoreImpl {
    /**
     * Write the PENDING row before any side effect. This is what makes an
     * interrupted action visible instead of invisible.
     */
    insert(input: {
        readonly projectId: string
        readonly databaseId: string
        readonly serviceId: string | null
        readonly databaseName: string
        readonly kind: DatabaseOperationKind
        readonly actor: string | null
        readonly idempotencyKey?: string | null
        readonly params?: Record<string, unknown> | null
        readonly confirmationTokenHash?: string | null
        readonly confirmationExpiresAt?: Date | null
    }) {
        return wrap(
            'Failed to write the database operation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(databaseOperations)
                            .values({
                                id: randomUUID(),
                                projectId: input.projectId,
                                databaseId: input.databaseId,
                                serviceId: input.serviceId,
                                databaseName: input.databaseName,
                                kind: input.kind,
                                status: 'pending',
                                actor: input.actor,
                                idempotencyKey: input.idempotencyKey ?? null,
                                attempt: 0,
                                confirmationTokenHash:
                                    input.confirmationTokenHash ?? null,
                                confirmationExpiresAt:
                                    input.confirmationExpiresAt ?? null,
                                params: input.params ?? null,
                                result: null,
                                errorCode: null,
                                error: null,
                                startedAt: null,
                                finishedAt: null,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                            .returning(operationColumns)
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The database operation was not written',
                        })
                    )
                }
                return toDatabaseOperation(row)
            })
        )
    }

    /** The side effect starts here: `running`, `startedAt`, one more attempt. */
    markRunning(id: string) {
        return wrap(
            'Failed to start the database operation',
            Effect.gen({ self: this }, function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseOperations)
                            .set({
                                status: 'running',
                                startedAt: new Date(),
                                attempt: sql`${databaseOperations.attempt} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(eq(databaseOperations.id, id))
                            .returning(operationColumns)
                        return updated ?? null
                    })
                )
                if (row === null) return yield* this.notFound(id)
                return toDatabaseOperation(row)
            })
        )
    }

    succeed(
        id: string,
        result: Record<string, unknown>,
        finishedAt = new Date()
    ) {
        return this.finish(id, {
            status: 'succeeded',
            result,
            errorCode: null,
            error: null,
            finishedAt,
        })
    }

    refuse(
        id: string,
        errorCode: DatabaseOperationErrorCode,
        error: string,
        finishedAt = new Date()
    ) {
        return this.finish(id, {
            status: 'refused',
            result: null,
            errorCode,
            error,
            finishedAt,
        })
    }

    fail(
        id: string,
        errorCode: DatabaseOperationErrorCode,
        error: string,
        finishedAt = new Date()
    ) {
        return this.finish(id, {
            status: 'failed',
            result: null,
            errorCode,
            error,
            finishedAt,
        })
    }

    private finish(
        id: string,
        input: {
            readonly status: 'succeeded' | 'refused' | 'failed'
            readonly result: Record<string, unknown> | null
            readonly errorCode: DatabaseOperationErrorCode | null
            readonly error: string | null
            readonly finishedAt: Date
        }
    ) {
        return wrap(
            'Failed to finish the database operation',
            Effect.gen({ self: this }, function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(databaseOperations)
                            .set({
                                status: input.status,
                                result: input.result,
                                errorCode: input.errorCode,
                                error: input.error,
                                finishedAt: input.finishedAt,
                                updatedAt: new Date(),
                            })
                            .where(eq(databaseOperations.id, id))
                            .returning(operationColumns)
                        return updated ?? null
                    })
                )
                if (row === null) return yield* this.notFound(id)
                return toDatabaseOperation(row)
            })
        )
    }

    findById(id: string) {
        return wrap(
            'Failed to read the database operation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select(operationColumns)
                            .from(databaseOperations)
                            .where(eq(databaseOperations.id, id))
                            .limit(1)
                        return row === undefined ? null : toDatabaseOperation(row)
                    })
                )
            })
        )
    }

    /** The history read: one database, newest first. */
    listByDatabase(databaseId: string, limit: number) {
        return wrap(
            'Failed to list the database operations',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select(operationColumns)
                            .from(databaseOperations)
                            .where(eq(databaseOperations.databaseId, databaseId))
                            .orderBy(desc(databaseOperations.createdAt))
                            .limit(limit)
                        return rows.map(toDatabaseOperation)
                    })
                )
            })
        )
    }

    /**
     * The newest pending delete plan for a database. `delete` adopts this row:
     * the token was minted here, and closing a second row would split one
     * attempt into two pieces of history.
     */
    newestPendingDelete(databaseId: string) {
        return wrap(
            'Failed to read the delete plan',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select({
                                ...operationColumns,
                                confirmationTokenHash:
                                    databaseOperations.confirmationTokenHash,
                            })
                            .from(databaseOperations)
                            .where(
                                and(
                                    eq(databaseOperations.databaseId, databaseId),
                                    eq(databaseOperations.kind, 'delete'),
                                    eq(databaseOperations.status, 'pending')
                                )
                            )
                            .orderBy(desc(databaseOperations.createdAt))
                            .limit(1)
                        return row === undefined ? null : row
                    })
                )
            })
        )
    }

    private notFound(id: string) {
        return Effect.fail(
            new RuntimeNotFound({
                reason: `Database operation "${id}" was not found`,
            })
        )
    }
}

export class DatabaseOperationStore extends Context.Service<
    DatabaseOperationStore,
    DatabaseOperationStoreShape
>()('runtime/DatabaseOperationStore') {
    static readonly live: DatabaseOperationStoreShape =
        new DatabaseOperationStoreImpl()
}
