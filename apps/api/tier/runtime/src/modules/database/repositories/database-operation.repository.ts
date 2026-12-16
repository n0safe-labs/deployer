import { randomUUID } from 'node:crypto'

import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { databaseOperations } from '@deployer/schema/global/runtime/database-operation'
import {
    databaseOperationErrorCodeSchema,
    type DatabaseOperation,
    type DatabaseOperationErrorCode,
    type DatabaseOperationKind,
} from '@deployer/runtime-contracts'

import { RuntimeDb } from '../../../core/database/runtime-db'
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
    state: databaseOperations.state,
    leaseOwner: databaseOperations.leaseOwner,
    leaseExpiresAt: databaseOperations.leaseExpiresAt,
    heartbeatAt: databaseOperations.heartbeatAt,
    interruptedAt: databaseOperations.interruptedAt,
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
        state: row.state,
        leaseOwner: row.leaseOwner ?? null,
        leaseExpiresAt: row.leaseExpiresAt ?? null,
        heartbeatAt: row.heartbeatAt ?? null,
        interruptedAt: row.interruptedAt ?? null,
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
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(databaseOperations)
                        .values({
                            id: randomUUID(),
                            projectId: input.projectId,
                            databaseId: input.databaseId,
                            serviceId: input.serviceId,
                            databaseName: input.databaseName,
                            kind: input.kind,
                            status: 'pending',
                            state: 'pending',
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
                        .onConflictDoNothing()
                        .returning(operationColumns)
                    if (created !== undefined) return created
                    if (
                        input.idempotencyKey === undefined ||
                        input.idempotencyKey === null
                    ) {
                        return null
                    }
                    const [existing] = await db
                        .select(operationColumns)
                        .from(databaseOperations)
                        .where(
                            and(
                                eq(
                                    databaseOperations.databaseId,
                                    input.databaseId
                                ),
                                eq(
                                    databaseOperations.idempotencyKey,
                                    input.idempotencyKey
                                )
                            )
                        )
                        .limit(1)
                    return existing ?? null
                })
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

    /**
     * The side effect starts here: `running`, `startedAt`, one more attempt,
     * and a durable lease so a crashed replica's operation can be reaped.
     */
    markRunning(id: string, owner = 'runtime', ttlMs = 60 * 60 * 1_000) {
        return wrap(
            'Failed to start the database operation',
            Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const now = new Date()
                    const [updated] = await db
                        .update(databaseOperations)
                        .set({
                            status: 'running',
                            state: 'running',
                            startedAt: now,
                            attempt: sql`${databaseOperations.attempt} + 1`,
                            leaseOwner: owner,
                            leaseExpiresAt: new Date(
                                now.getTime() + Math.max(1, ttlMs)
                            ),
                            heartbeatAt: now,
                            updatedAt: now,
                        })
                        .where(eq(databaseOperations.id, id))
                        .returning(operationColumns)
                    return updated ?? null
                })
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
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseOperations)
                        .set({
                            status: input.status,
                            state: input.status,
                            result: input.result,
                            errorCode: input.errorCode,
                            error: input.error,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            finishedAt: input.finishedAt,
                            updatedAt: new Date(),
                        })
                        .where(eq(databaseOperations.id, id))
                        .returning(operationColumns)
                    return updated ?? null
                })
                if (row === null) return yield* this.notFound(id)
                return toDatabaseOperation(row)
            })
        )
    }

    findById(id: string) {
        return wrap(
            'Failed to read the database operation',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select(operationColumns)
                        .from(databaseOperations)
                        .where(eq(databaseOperations.id, id))
                        .limit(1)
                    return row === undefined ? null : toDatabaseOperation(row)
                })
            })
        )
    }

    /** The history read: one database, newest first. */
    listByDatabase(databaseId: string, limit: number) {
        return wrap(
            'Failed to list the database operations',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select(operationColumns)
                        .from(databaseOperations)
                        .where(eq(databaseOperations.databaseId, databaseId))
                        .orderBy(desc(databaseOperations.createdAt))
                        .limit(limit)
                    return rows.map(toDatabaseOperation)
                })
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
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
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
                    return row ?? null
                })
            })
        )
    }

    /**
     * Atomic claim of a pending operation for one worker/replica. Returns null
     * when another replica already claimed or completed the row.
     */
    claim(id: string, owner: string, ttlMs: number, now = new Date()) {
        return wrap(
            'Failed to claim the database operation',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseOperations)
                        .set({
                            status: 'running',
                            state: 'running',
                            startedAt: sql`coalesce(${databaseOperations.startedAt}, ${now})`,
                            attempt: sql`${databaseOperations.attempt} + 1`,
                            leaseOwner: owner,
                            leaseExpiresAt: new Date(
                                now.getTime() + Math.max(1, ttlMs)
                            ),
                            heartbeatAt: now,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(databaseOperations.id, id),
                                eq(databaseOperations.status, 'pending')
                            )
                        )
                        .returning(operationColumns)
                    return updated ?? null
                })
                return row === null ? null : toDatabaseOperation(row)
            })
        )
    }

    /**
     * Durable cross-replica lease for a restore drill: the partial unique index
     * (`database_operations_drill_active_uidx`) admits one active drill row per
     * database. Returns null when another replica holds the active drill.
     */
    acquireDrillLease(input: {
        readonly databaseId: string
        readonly projectId: string
        readonly serviceId: string | null
        readonly databaseName: string
        readonly params?: Record<string, unknown> | null
        readonly owner: string
        readonly ttlMs: number
        readonly now?: Date
    }) {
        return wrap(
            'Failed to acquire the restore-drill lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const now = input.now ?? new Date()
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(databaseOperations)
                        .values({
                            id: randomUUID(),
                            projectId: input.projectId,
                            databaseId: input.databaseId,
                            serviceId: input.serviceId,
                            databaseName: input.databaseName,
                            kind: 'drill',
                            status: 'running',
                            state: 'running',
                            actor: null,
                            idempotencyKey: null,
                            attempt: 1,
                            confirmationTokenHash: null,
                            confirmationExpiresAt: null,
                            params: input.params ?? null,
                            result: null,
                            errorCode: null,
                            error: null,
                            startedAt: now,
                            finishedAt: null,
                            leaseOwner: input.owner,
                            leaseExpiresAt: new Date(
                                now.getTime() + Math.max(1, input.ttlMs)
                            ),
                            heartbeatAt: now,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoNothing()
                        .returning(operationColumns)
                    return created ?? null
                })
                return row === null ? null : toDatabaseOperation(row)
            })
        )
    }

    /** Extend a live lease; null when the owner no longer holds it. */
    heartbeat(id: string, owner: string, ttlMs: number, now = new Date()) {
        return wrap(
            'Failed to renew the database operation lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseOperations)
                        .set({
                            heartbeatAt: now,
                            leaseExpiresAt: new Date(
                                now.getTime() + Math.max(1, ttlMs)
                            ),
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(databaseOperations.id, id),
                                eq(databaseOperations.leaseOwner, owner),
                                eq(databaseOperations.status, 'running')
                            )
                        )
                        .returning(operationColumns)
                    return updated ?? null
                })
                return row === null ? null : toDatabaseOperation(row)
            })
        )
    }

    /** Explicit lease release; the operation stays whatever status it has. */
    releaseLease(id: string, owner: string) {
        return wrap(
            'Failed to release the database operation lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db
                        .update(databaseOperations)
                        .set({
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(databaseOperations.id, id),
                                eq(databaseOperations.leaseOwner, owner)
                            )
                        )
                })
            })
        )
    }

    /**
     * Reap stale pending/running operations. A running row whose lease has
     * expired (or which never had one and has not been updated within
     * `staleMs`) becomes failed/interrupted with code `operation_interrupted`.
     * A pending row older than `staleMs` (or an expired pending delete plan) is
     * reaped too; a live delete confirmation is left alone.
     */
    reapStale(now = new Date(), staleMs = 5 * 60 * 1000) {
        return wrap(
            'Failed to reap stale database operations',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const cutoff = new Date(now.getTime() - Math.max(1, staleMs))
                const rows = yield* database.use(async (db) => {
                    const [updated] = await Promise.all([
                        db
                            .update(databaseOperations)
                            .set({
                                status: 'failed',
                                state: 'interrupted',
                                errorCode: 'operation_interrupted',
                                error: 'operation_interrupted: the operation stopped before it finished and its lease expired',
                                interruptedAt: now,
                                finishedAt: now,
                                leaseOwner: null,
                                leaseExpiresAt: null,
                                updatedAt: now,
                            })
                            .where(
                                or(
                                    and(
                                        eq(
                                            databaseOperations.status,
                                            'running'
                                        ),
                                        or(
                                            lte(
                                                databaseOperations.leaseExpiresAt,
                                                now
                                            ),
                                            and(
                                                isNull(
                                                    databaseOperations.leaseExpiresAt
                                                ),
                                                lte(
                                                    databaseOperations.updatedAt,
                                                    cutoff
                                                )
                                            )
                                        )
                                    ),
                                    and(
                                        eq(
                                            databaseOperations.status,
                                            'pending'
                                        ),
                                        or(
                                            and(
                                                sql`${databaseOperations.kind}::text <> 'delete'`,
                                                lte(
                                                    databaseOperations.updatedAt,
                                                    cutoff
                                                )
                                            ),
                                            and(
                                                eq(
                                                    databaseOperations.kind,
                                                    'delete'
                                                ),
                                                lte(
                                                    databaseOperations.confirmationExpiresAt,
                                                    now
                                                )
                                            )
                                        )
                                    )
                                )
                            )
                            .returning(operationColumns),
                    ])
                    return updated ?? []
                })
                return rows.map(toDatabaseOperation)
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
