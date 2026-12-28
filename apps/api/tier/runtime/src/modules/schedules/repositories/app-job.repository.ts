import { and, asc, eq, gt, inArray, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    appJobs,
    type AppJobRow,
    type NewAppJobRow,
} from '@deployer/schema/global/runtime/app-job'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type AppJobStatus =
    'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'

/** Durable one-shot app job row, with the action seam for the worker. */
export type AppJob = {
    readonly id: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly status: AppJobStatus
    readonly command: string
    readonly payload: Record<string, unknown>
    readonly result: unknown
    readonly error: string | null
    readonly idempotencyKey: string | null
    readonly attempt: number
    readonly maxAttempts: number
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly expiresAt: Date
}

export type AppJobRepositoryRequirements = DatabasePort

const toJob = (row: AppJobRow): AppJob => ({
    id: row.id,
    serviceId: row.serviceId,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    status: row.status,
    command: row.command,
    payload: row.payload,
    result: row.result ?? null,
    error: row.error,
    idempotencyKey: row.idempotencyKey,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    timeoutSeconds: row.timeoutSeconds,
    ttlSeconds: row.ttlSeconds,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    expiresAt: row.expiresAt,
})

export type AppJobRepositoryShape = {
    /**
     * Insert a queued job; a live conflict on `(service_id, idempotency_key)`
     * returns the existing row (`created: false`) instead of a second job or a
     * second execution.
     */
    readonly enqueue: (input: {
        readonly serviceId: string
        readonly projectId: string | null
        readonly deploymentId: string | null
        readonly command: string
        readonly payload: Record<string, unknown>
        readonly idempotencyKey: string | null
        readonly timeoutSeconds: number
        readonly ttlSeconds: number
        readonly expiresAt: Date
    }) => Effect.Effect<
        { readonly job: AppJob; readonly created: boolean },
        StorageFailure,
        AppJobRepositoryRequirements
    >
    readonly findByIdempotencyKey: (
        serviceId: string,
        idempotencyKey: string
    ) => Effect.Effect<
        AppJob | null,
        StorageFailure,
        AppJobRepositoryRequirements
    >
    readonly find: (
        serviceId: string,
        id: string
    ) => Effect.Effect<
        AppJob | null,
        StorageFailure,
        AppJobRepositoryRequirements
    >
    readonly countActive: (
        serviceId: string
    ) => Effect.Effect<number, StorageFailure, AppJobRepositoryRequirements>
    /** Claim one queued, unexpired row atomically; null when another worker won. */
    readonly claim: (
        id: string,
        now: Date
    ) => Effect.Effect<
        AppJob | null,
        StorageFailure,
        AppJobRepositoryRequirements
    >
    readonly finish: (
        id: string,
        patch: {
            readonly status: 'succeeded' | 'failed' | 'cancelled'
            readonly result?: unknown
            readonly error?: string | null
            readonly finishedAt: Date
        }
    ) => Effect.Effect<
        AppJob | null,
        StorageFailure,
        AppJobRepositoryRequirements
    >
    /** Queued, unexpired job ids for the periodic recovery sweep, oldest first. */
    readonly listQueuedIds: (
        now: Date,
        limit: number
    ) => Effect.Effect<
        string[],
        StorageFailure,
        AppJobRepositoryRequirements
    >
    /** Settle queued/running rows whose `expires_at` has passed (TTL reaper). */
    readonly expireOverdue: (
        now: Date
    ) => Effect.Effect<number, StorageFailure, AppJobRepositoryRequirements>
}

export class AppJobRepositoryImpl implements AppJobRepositoryShape {
    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<A, StorageFailure, AppJobRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    enqueue(
        input: Parameters<AppJobRepositoryShape['enqueue']>[0]
    ): ReturnType<AppJobRepositoryShape['enqueue']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const values: NewAppJobRow = {
                    serviceId: input.serviceId,
                    projectId: input.projectId,
                    deploymentId: input.deploymentId,
                    status: 'queued',
                    command: input.command,
                    payload: input.payload,
                    idempotencyKey: input.idempotencyKey,
                    attempt: 1,
                    maxAttempts: 1,
                    timeoutSeconds: input.timeoutSeconds,
                    ttlSeconds: input.ttlSeconds,
                    expiresAt: input.expiresAt,
                }
                const [inserted] = yield* db
                    .insert(appJobs)
                    .values(values)
                    // The partial unique index on (service_id, idempotency_key) turns a
                    // duplicate key into a no-op; the caller returns the existing row.
                    .onConflictDoNothing()
                    .returning()
                if (inserted !== undefined) {
                    return { job: toJob(inserted), created: true }
                }
                if (input.idempotencyKey === null) {
                    return yield* new StorageFailure({
                        cause: new Error('app job enqueue wrote no row'),
                    })
                }
                const [existing] = yield* db
                    .select()
                    .from(appJobs)
                    .where(
                        and(
                            eq(appJobs.serviceId, input.serviceId),
                            eq(appJobs.idempotencyKey, input.idempotencyKey)
                        )
                    )
                    .limit(1)
                if (existing === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error(
                            'app job idempotency conflict found no existing row'
                        ),
                    })
                }
                return { job: toJob(existing), created: false }
            })
        )
    }

    findByIdempotencyKey(
        serviceId: string,
        idempotencyKey: string
    ): ReturnType<AppJobRepositoryShape['findByIdempotencyKey']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(appJobs)
                    .where(
                        and(
                            eq(appJobs.serviceId, serviceId),
                            eq(appJobs.idempotencyKey, idempotencyKey)
                        )
                    )
                    .limit(1)
                return row === undefined ? null : toJob(row)
            })
        )
    }

    find(
        serviceId: string,
        id: string
    ): ReturnType<AppJobRepositoryShape['find']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(appJobs)
                    .where(
                        and(
                            eq(appJobs.serviceId, serviceId),
                            eq(appJobs.id, id)
                        )
                    )
                    .limit(1)
                return row === undefined ? null : toJob(row)
            })
        )
    }

    countActive(
        serviceId: string
    ): ReturnType<AppJobRepositoryShape['countActive']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select({
                        count: sql<number>`count(*)::int`,
                    })
                    .from(appJobs)
                    .where(
                        and(
                            eq(appJobs.serviceId, serviceId),
                            inArray(appJobs.status, ['queued', 'running'])
                        )
                    )
                return row?.count ?? 0
            })
        )
    }

    claim(id: string, now: Date): ReturnType<AppJobRepositoryShape['claim']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(appJobs)
                    .set({
                        status: 'running',
                        startedAt: now,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(appJobs.id, id),
                            eq(appJobs.status, 'queued'),
                            gt(appJobs.expiresAt, now)
                        )
                    )
                    .returning()
                return row === undefined ? null : toJob(row)
            })
        )
    }

    finish(
        id: string,
        patch: Parameters<AppJobRepositoryShape['finish']>[1]
    ): ReturnType<AppJobRepositoryShape['finish']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(appJobs)
                    .set({
                        status: patch.status,
                        ...(patch.result === undefined
                            ? {}
                            : { result: patch.result }),
                        ...(patch.error === undefined
                            ? {}
                            : { error: patch.error }),
                        finishedAt: patch.finishedAt,
                        updatedAt: patch.finishedAt,
                    })
                    .where(
                        and(
                            eq(appJobs.id, id),
                            inArray(appJobs.status, ['queued', 'running'])
                        )
                    )
                    .returning()
                return row === undefined ? null : toJob(row)
            })
        )
    }

    listQueuedIds(
        now: Date,
        limit: number
    ): ReturnType<AppJobRepositoryShape['listQueuedIds']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select({ id: appJobs.id })
                    .from(appJobs)
                    .where(
                        and(
                            eq(appJobs.status, 'queued'),
                            gt(appJobs.expiresAt, now)
                        )
                    )
                    .orderBy(asc(appJobs.createdAt))
                    .limit(limit)
                return rows.map((row) => row.id)
            })
        )
    }

    expireOverdue(
        now: Date
    ): ReturnType<AppJobRepositoryShape['expireOverdue']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .update(appJobs)
                    .set({
                        status: 'expired',
                        finishedAt: now,
                        updatedAt: now,
                        error: 'App job TTL expired',
                    })
                    .where(
                        and(
                            inArray(appJobs.status, ['queued', 'running']),
                            lte(appJobs.expiresAt, now)
                        )
                    )
                    .returning({ id: appJobs.id })
                return rows.length
            })
        )
    }
}

export class AppJobRepository extends Context.Service<
    AppJobRepository,
    AppJobRepositoryShape
>()('runtime/AppJobRepository') {
    static readonly live = AppJobRepositoryImpl
}
