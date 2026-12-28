import { randomUUID } from 'node:crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    inArray,
    lt,
    lte,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    JobQueueCancelInput,
    JobQueueCancelOutput,
    JobQueueClaimInput,
    JobQueueClaimOutput,
    JobQueueCompleteInput,
    JobQueueCompleteOutput,
    JobQueueDeadLetter,
    JobQueueDeadLetterListInput,
    JobQueueDeadLetterListOutput,
    JobQueueDeadLetterReplayInput,
    JobQueueDeadLetterReplayOutput,
    JobQueueEnqueueInput,
    JobQueueEnqueueOutput,
    JobQueueFailInput,
    JobQueueFailOutput,
    JobQueueGetInput,
    JobQueueGetOutput,
    JobQueueHeartbeatInput,
    JobQueueHeartbeatOutput,
    JobQueueJob,
    JobQueueListInput,
    JobQueueListOutput,
    JobQueueReapInput,
    JobQueueReapOutput,
    JobQueueSchedule,
    JobQueueScheduleDeleteInput,
    JobQueueScheduleDeleteOutput,
    JobQueueScheduleInput,
    JobQueueScheduleListInput,
    JobQueueScheduleListOutput,
    JobQueueScheduleUpsertOutput,
} from '@deployer/jobs-contracts'
import {
    jobQueueDeadLetters,
    jobQueueJobs,
    jobQueueSchedules,
} from '@deployer/schema/global/jobs/job-queue'
import {
    BackgroundDatabasePort,
    DatabasePort,
    StorageFailure,
    databaseTransaction,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    DEFAULT_LEASE_DURATION_SEC,
    exponentialBackoffMs,
    scheduleIdempotencyKey,
} from '../job-queue.policy'

type JobRow = typeof jobQueueJobs.$inferSelect
type DeadLetterRow = typeof jobQueueDeadLetters.$inferSelect
type ScheduleRow = typeof jobQueueSchedules.$inferSelect

const TERMINAL_STATUSES = [
    'succeeded',
    'failed',
    'cancelled',
    'dead_lettered',
] as const

const DUE_SCHEDULE_LIMIT = 100

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

function toJob(row: JobRow): JobQueueJob {
    return {
        id: row.id,
        queue: row.queue,
        kind: row.kind,
        status: row.status,
        idempotencyKey: row.idempotencyKey,
        payload: row.payload,
        priority: row.priority,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        availableAt: row.availableAt.toISOString(),
        workerId: row.workerId,
        lockToken: row.lockToken,
        leaseExpiresAt: iso(row.leaseExpiresAt),
        lastHeartbeatAt: iso(row.lastHeartbeatAt),
        startedAt: iso(row.startedAt),
        completedAt: iso(row.completedAt),
        lastError: row.lastError,
        result: (row.result ?? null) as JobQueueJob['result'],
        scheduleId: row.scheduleId,
        scheduledFor: iso(row.scheduledFor),
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toDeadLetter(row: DeadLetterRow): JobQueueDeadLetter {
    return {
        id: row.id,
        jobId: row.jobId,
        queue: row.queue,
        kind: row.kind,
        payload: row.payload,
        reason: row.reason,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        lastError: row.lastError,
        movedAt: row.movedAt.toISOString(),
        replayCount: row.replayCount,
        lastReplayAt: iso(row.lastReplayAt),
        metadata: row.metadata,
    }
}

function toSchedule(row: ScheduleRow): JobQueueSchedule {
    return {
        id: row.id,
        queue: row.queue,
        name: row.name,
        kind: row.kind,
        payload: row.payload,
        scheduleKind: row.scheduleKind,
        expression: row.expression,
        timezone: row.timezone,
        enabled: row.enabled,
        nextRunAt: row.nextRunAt.toISOString(),
        lastRunAt: iso(row.lastRunAt),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export type JobQueueRepositoryShape = {
    readonly enqueue: (
        input: JobQueueEnqueueInput
    ) => Effect.Effect<JobQueueEnqueueOutput, StorageFailure, DatabasePort>
    readonly claim: (
        input: JobQueueClaimInput
    ) => Effect.Effect<JobQueueClaimOutput, StorageFailure, DatabasePort>
    readonly heartbeat: (
        input: JobQueueHeartbeatInput
    ) => Effect.Effect<JobQueueHeartbeatOutput, StorageFailure, DatabasePort>
    readonly complete: (
        input: JobQueueCompleteInput
    ) => Effect.Effect<JobQueueCompleteOutput, StorageFailure, DatabasePort>
    readonly fail: (
        input: JobQueueFailInput
    ) => Effect.Effect<JobQueueFailOutput, StorageFailure, DatabasePort>
    readonly cancel: (
        input: JobQueueCancelInput
    ) => Effect.Effect<JobQueueCancelOutput, StorageFailure, DatabasePort>
    readonly get: (
        input: JobQueueGetInput
    ) => Effect.Effect<JobQueueGetOutput, StorageFailure, DatabasePort>
    readonly list: (
        input: JobQueueListInput
    ) => Effect.Effect<JobQueueListOutput, StorageFailure, DatabasePort>
    /** Returns the count of expired rows put back into the claimable pool. */
    readonly reapExpiredLeases: (
        input: JobQueueReapInput,
        now?: Date
    ) => Effect.Effect<
        JobQueueReapOutput,
        StorageFailure,
        BackgroundDatabasePort
    >
    readonly listDeadLetters: (
        input: JobQueueDeadLetterListInput
    ) => Effect.Effect<
        JobQueueDeadLetterListOutput,
        StorageFailure,
        DatabasePort
    >
    readonly replayDeadLetter: (
        input: JobQueueDeadLetterReplayInput
    ) => Effect.Effect<
        JobQueueDeadLetterReplayOutput,
        StorageFailure,
        DatabasePort
    >
    readonly upsertSchedule: (
        input: JobQueueScheduleInput,
        nextRunAt: Date
    ) => Effect.Effect<
        JobQueueScheduleUpsertOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listSchedules: (
        input: JobQueueScheduleListInput
    ) => Effect.Effect<JobQueueScheduleListOutput, StorageFailure, DatabasePort>
    readonly deleteSchedule: (
        input: JobQueueScheduleDeleteInput
    ) => Effect.Effect<
        JobQueueScheduleDeleteOutput,
        StorageFailure,
        DatabasePort
    >
    readonly listDueSchedules: (
        now: Date
    ) => Effect.Effect<
        JobQueueSchedule[],
        StorageFailure,
        BackgroundDatabasePort
    >
    readonly materializeSchedule: (input: {
        readonly schedule: JobQueueSchedule
        readonly scheduledFor: Date
        readonly nextRunAt: Date
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, BackgroundDatabasePort>
    readonly pruneTerminal: (
        cutoff: Date,
        limit: number
    ) => Effect.Effect<number, StorageFailure, BackgroundDatabasePort>
}

/**
 * The durable job queue, dead letters and schedules over the jobs database.
 *
 * Every write that ends or extends a claim carries the worker id, lock token
 * and `running` status in its guard, so a worker that lost its lease can never
 * overwrite the job's new owner. Every method fails only with `StorageFailure`.
 */
export class JobQueueRepository extends Context.Service<
    JobQueueRepository,
    JobQueueRepositoryShape
>()('jobs/JobQueueRepository') {
    static readonly live = class JobQueueRepositoryImpl implements JobQueueRepositoryShape {
        enqueue(
            input: JobQueueEnqueueInput
        ): ReturnType<JobQueueRepositoryShape['enqueue']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const idempotencyKey =
                            input.idempotencyKey ?? randomUUID()
                        const now = new Date()
                        const inserted = yield* db
                            .insert(jobQueueJobs)
                            .values({
                                queue: input.queue,
                                kind: input.kind,
                                payload: input.payload ?? {},
                                idempotencyKey,
                                priority: input.priority ?? 0,
                                maxAttempts: input.maxAttempts ?? 5,
                                availableAt:
                                    input.availableAt === undefined
                                        ? now
                                        : new Date(input.availableAt),
                                metadata: input.metadata ?? null,
                            })
                            .onConflictDoNothing({
                                target: [
                                    jobQueueJobs.queue,
                                    jobQueueJobs.idempotencyKey,
                                ],
                            })
                            .returning()
                        const created = inserted[0]
                        if (created !== undefined) {
                            return {
                                job: toJob(created),
                                deduplicated: false,
                            }
                        }

                        const existing = yield* db
                            .select()
                            .from(jobQueueJobs)
                            .where(
                                and(
                                    eq(jobQueueJobs.queue, input.queue),
                                    eq(
                                        jobQueueJobs.idempotencyKey,
                                        idempotencyKey
                                    )
                                )
                            )
                            .limit(1)
                        const row = existing[0]
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        `idempotency key ${idempotencyKey} conflicted but no row exists`
                                    ),
                                })
                            )
                        }
                        return { job: toJob(row), deduplicated: true }
                    })
                )
            })
        }

        claim(
            input: JobQueueClaimInput
        ): ReturnType<JobQueueRepositoryShape['claim']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const conditions: SQL[] = [
                            eq(jobQueueJobs.status, 'queued'),
                            eq(jobQueueJobs.queue, input.queue),
                            lte(jobQueueJobs.availableAt, now),
                        ]
                        if (
                            input.kinds !== undefined &&
                            input.kinds.length > 0
                        ) {
                            conditions.push(
                                inArray(jobQueueJobs.kind, [...input.kinds])
                            )
                        }
                        const candidates = yield* tx
                            .select({ id: jobQueueJobs.id })
                            .from(jobQueueJobs)
                            .where(and(...conditions))
                            .orderBy(
                                desc(jobQueueJobs.priority),
                                asc(jobQueueJobs.availableAt),
                                asc(jobQueueJobs.createdAt)
                            )
                            .limit(input.limit)
                            .for('update', { skipLocked: true })

                        const leaseMs =
                            (input.leaseDurationSec ??
                                DEFAULT_LEASE_DURATION_SEC) * 1000
                        const jobs: JobQueueJob[] = []
                        for (const candidate of candidates) {
                            const [row] = yield* tx
                                .update(jobQueueJobs)
                                .set({
                                    status: 'running',
                                    workerId: input.workerId,
                                    lockToken: randomUUID(),
                                    attempts: sql`${jobQueueJobs.attempts} + 1`,
                                    startedAt: sql`coalesce(${jobQueueJobs.startedAt}, ${now.toISOString()}::timestamptz)`,
                                    leaseExpiresAt: new Date(
                                        now.getTime() + leaseMs
                                    ),
                                    lastHeartbeatAt: now,
                                    updatedAt: now,
                                })
                                .where(eq(jobQueueJobs.id, candidate.id))
                                .returning()
                            if (row !== undefined) jobs.push(toJob(row))
                        }
                        return { jobs }
                    })
                )
            })
        }

        heartbeat(
            input: JobQueueHeartbeatInput
        ): ReturnType<JobQueueRepositoryShape['heartbeat']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const leaseMs =
                            (input.extendLeaseSec ??
                                DEFAULT_LEASE_DURATION_SEC) * 1000
                        const [row] = yield* db
                            .update(jobQueueJobs)
                            .set({
                                lastHeartbeatAt: now,
                                leaseExpiresAt: new Date(
                                    now.getTime() + leaseMs
                                ),
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(jobQueueJobs.id, input.jobId),
                                    eq(jobQueueJobs.workerId, input.workerId),
                                    eq(jobQueueJobs.lockToken, input.lockToken),
                                    eq(jobQueueJobs.status, 'running')
                                )
                            )
                            .returning()
                        return { job: row === undefined ? null : toJob(row) }
                    })
                )
            })
        }

        complete(
            input: JobQueueCompleteInput
        ): ReturnType<JobQueueRepositoryShape['complete']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const [row] = yield* db
                            .update(jobQueueJobs)
                            .set({
                                status: 'succeeded',
                                completedAt: now,
                                result: input.result ?? null,
                                lockToken: null,
                                leaseExpiresAt: null,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(jobQueueJobs.id, input.jobId),
                                    eq(jobQueueJobs.workerId, input.workerId),
                                    eq(jobQueueJobs.lockToken, input.lockToken),
                                    eq(jobQueueJobs.status, 'running')
                                )
                            )
                            .returning()
                        return { job: row === undefined ? null : toJob(row) }
                    })
                )
            })
        }

        fail(
            input: JobQueueFailInput
        ): ReturnType<JobQueueRepositoryShape['fail']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [held] = yield* tx
                            .select()
                            .from(jobQueueJobs)
                            .where(
                                and(
                                    eq(jobQueueJobs.id, input.jobId),
                                    eq(jobQueueJobs.workerId, input.workerId),
                                    eq(jobQueueJobs.lockToken, input.lockToken),
                                    eq(jobQueueJobs.status, 'running')
                                )
                            )
                            .for('update')
                        if (held === undefined) return { outcome: null }

                        const now = new Date()
                        const retryable = input.retryable ?? true
                        if (retryable && held.attempts < held.maxAttempts) {
                            const retryDelay =
                                input.retryDelayMs ??
                                exponentialBackoffMs(held.attempts)
                            const [row] = yield* tx
                                .update(jobQueueJobs)
                                .set({
                                    status: 'queued',
                                    availableAt: new Date(
                                        now.getTime() + retryDelay
                                    ),
                                    lastError: input.error,
                                    workerId: null,
                                    lockToken: null,
                                    leaseExpiresAt: null,
                                    lastHeartbeatAt: null,
                                    updatedAt: now,
                                })
                                .where(eq(jobQueueJobs.id, held.id))
                                .returning()
                            return {
                                outcome: {
                                    job: toJob(row ?? held),
                                    deadLetter: null,
                                },
                            }
                        }

                        const [failed] = yield* tx
                            .update(jobQueueJobs)
                            .set({
                                status: 'dead_lettered',
                                completedAt: now,
                                lastError: input.error,
                                lockToken: null,
                                leaseExpiresAt: null,
                                updatedAt: now,
                            })
                            .where(eq(jobQueueJobs.id, held.id))
                            .returning()
                        const deadLetterRow = failed ?? held
                        const [dead] = yield* tx
                            .insert(jobQueueDeadLetters)
                            .values({
                                jobId: held.id,
                                queue: held.queue,
                                kind: held.kind,
                                payload: held.payload,
                                reason: retryable
                                    ? 'max_attempts_exceeded'
                                    : 'non_retryable',
                                attempts: held.attempts,
                                maxAttempts: held.maxAttempts,
                                lastError: input.error,
                                metadata: held.metadata,
                            })
                            .returning()
                        return {
                            outcome: {
                                job: toJob(deadLetterRow),
                                deadLetter:
                                    dead === undefined
                                        ? null
                                        : toDeadLetter(dead),
                            },
                        }
                    })
                )
            })
        }

        cancel(
            input: JobQueueCancelInput
        ): ReturnType<JobQueueRepositoryShape['cancel']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const [row] = yield* db
                            .update(jobQueueJobs)
                            .set({
                                status: 'cancelled',
                                completedAt: now,
                                lastError: input.reason ?? 'cancelled',
                                workerId: null,
                                lockToken: null,
                                leaseExpiresAt: null,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(jobQueueJobs.id, input.jobId),
                                    inArray(jobQueueJobs.status, [
                                        'queued',
                                        'running',
                                    ])
                                )
                            )
                            .returning()
                        return { job: row === undefined ? null : toJob(row) }
                    })
                )
            })
        }

        get(
            input: JobQueueGetInput
        ): ReturnType<JobQueueRepositoryShape['get']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(jobQueueJobs)
                            .where(eq(jobQueueJobs.id, input.jobId))
                            .limit(1)
                        return { job: row === undefined ? null : toJob(row) }
                    })
                )
            })
        }

        list(
            input: JobQueueListInput
        ): ReturnType<JobQueueRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = []
                        if (input.queue !== undefined) {
                            conditions.push(eq(jobQueueJobs.queue, input.queue))
                        }
                        if (input.kind !== undefined) {
                            conditions.push(eq(jobQueueJobs.kind, input.kind))
                        }
                        if (input.status !== undefined) {
                            conditions.push(
                                eq(jobQueueJobs.status, input.status)
                            )
                        }
                        const where = and(...conditions)
                        const rows = yield* db
                            .select()
                            .from(jobQueueJobs)
                            .where(where)
                            .orderBy(desc(jobQueueJobs.createdAt))
                            .limit(input.limit ?? 100)
                            .offset(input.offset ?? 0)
                        const totals = yield* db
                            .select({ value: count() })
                            .from(jobQueueJobs)
                            .where(where)
                        return {
                            items: rows.map(toJob),
                            total: Number(totals[0]?.value ?? 0),
                        }
                    })
                )
            })
        }

        reapExpiredLeases(
            input: JobQueueReapInput,
            now: Date = new Date()
        ): ReturnType<JobQueueRepositoryShape['reapExpiredLeases']> {
            return Effect.gen(function* () {
                const database = yield* BackgroundDatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = [
                            eq(jobQueueJobs.status, 'running'),
                            lte(jobQueueJobs.leaseExpiresAt, now),
                        ]
                        if (input.queue !== undefined) {
                            conditions.push(eq(jobQueueJobs.queue, input.queue))
                        }
                        const expired = yield* tx
                            .select()
                            .from(jobQueueJobs)
                            .where(and(...conditions))
                            .for('update', { skipLocked: true })

                        let released = 0
                        // ponytail: one guarded update per expired row; batch by
                        // queue if expired-lease volume ever makes this a hot path.
                        for (const held of expired) {
                            if (held.attempts >= held.maxAttempts) {
                                yield* tx
                                    .update(jobQueueJobs)
                                    .set({
                                        status: 'dead_lettered',
                                        completedAt: now,
                                        lastError: 'lease expired',
                                        workerId: null,
                                        lockToken: null,
                                        leaseExpiresAt: null,
                                        lastHeartbeatAt: null,
                                        updatedAt: now,
                                    })
                                    .where(eq(jobQueueJobs.id, held.id))
                                yield* tx.insert(jobQueueDeadLetters).values({
                                    jobId: held.id,
                                    queue: held.queue,
                                    kind: held.kind,
                                    payload: held.payload,
                                    reason: 'expired',
                                    attempts: held.attempts,
                                    maxAttempts: held.maxAttempts,
                                    lastError: 'lease expired',
                                    metadata: held.metadata,
                                })
                            } else {
                                yield* tx
                                    .update(jobQueueJobs)
                                    .set({
                                        status: 'queued',
                                        workerId: null,
                                        lockToken: null,
                                        leaseExpiresAt: null,
                                        lastHeartbeatAt: null,
                                        availableAt: now,
                                        updatedAt: now,
                                    })
                                    .where(eq(jobQueueJobs.id, held.id))
                                released += 1
                            }
                        }
                        return { released }
                    })
                )
            })
        }

        listDeadLetters(
            input: JobQueueDeadLetterListInput
        ): ReturnType<JobQueueRepositoryShape['listDeadLetters']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = []
                        if (input.queue !== undefined) {
                            conditions.push(
                                eq(jobQueueDeadLetters.queue, input.queue)
                            )
                        }
                        if (input.kind !== undefined) {
                            conditions.push(
                                eq(jobQueueDeadLetters.kind, input.kind)
                            )
                        }
                        const where = and(...conditions)
                        const rows = yield* db
                            .select()
                            .from(jobQueueDeadLetters)
                            .where(where)
                            .orderBy(desc(jobQueueDeadLetters.movedAt))
                            .limit(input.limit ?? 100)
                            .offset(input.offset ?? 0)
                        const totals = yield* db
                            .select({ value: count() })
                            .from(jobQueueDeadLetters)
                            .where(where)
                        return {
                            items: rows.map(toDeadLetter),
                            total: Number(totals[0]?.value ?? 0),
                        }
                    })
                )
            })
        }

        replayDeadLetter(
            input: JobQueueDeadLetterReplayInput
        ): ReturnType<JobQueueRepositoryShape['replayDeadLetter']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [deadLetter] = yield* tx
                            .select()
                            .from(jobQueueDeadLetters)
                            .where(eq(jobQueueDeadLetters.id, input.id))
                            .for('update')
                        if (deadLetter === undefined) return null

                        const now = new Date()
                        const [inserted] = yield* tx
                            .insert(jobQueueJobs)
                            .values({
                                queue: deadLetter.queue,
                                kind: deadLetter.kind,
                                payload: deadLetter.payload,
                                idempotencyKey: `replay:${deadLetter.id}:${randomUUID()}`,
                                maxAttempts: deadLetter.maxAttempts,
                                availableAt: now,
                                metadata: deadLetter.metadata,
                            })
                            .returning()
                        if (inserted === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        `replay insert for dead letter ${deadLetter.id} returned no row`
                                    ),
                                })
                            )
                        }
                        const [replayed] = yield* tx
                            .update(jobQueueDeadLetters)
                            .set({
                                replayCount: sql`${jobQueueDeadLetters.replayCount} + 1`,
                                lastReplayAt: now,
                            })
                            .where(eq(jobQueueDeadLetters.id, deadLetter.id))
                            .returning()
                        return {
                            job: toJob(inserted),
                            deadLetter: toDeadLetter(replayed ?? deadLetter),
                        }
                    })
                )
            })
        }

        upsertSchedule(
            input: JobQueueScheduleInput,
            nextRunAt: Date
        ): ReturnType<JobQueueRepositoryShape['upsertSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const payload = input.payload ?? {}
                        const timezone = input.schedule.timezone ?? 'UTC'
                        const enabled = input.enabled ?? true
                        const existing = yield* db
                            .select()
                            .from(jobQueueSchedules)
                            .where(
                                and(
                                    eq(jobQueueSchedules.queue, input.queue),
                                    eq(jobQueueSchedules.name, input.name)
                                )
                            )
                            .limit(1)
                        const current = existing[0]
                        // A worker boot re-upserts unchanged schedules; keep the
                        // existing next occurrence so repeated restarts cannot
                        // starve a periodic job. A changed schedule/enable state
                        // starts from the freshly computed occurrence.
                        const preservedNextRunAt =
                            current !== undefined &&
                            current.enabled === enabled &&
                            current.scheduleKind === input.schedule.kind &&
                            current.expression === input.schedule.expression &&
                            current.timezone === timezone
                                ? current.nextRunAt
                                : nextRunAt
                        const [row] = yield* db
                            .insert(jobQueueSchedules)
                            .values({
                                queue: input.queue,
                                name: input.name,
                                kind: input.kind,
                                payload,
                                scheduleKind: input.schedule.kind,
                                expression: input.schedule.expression,
                                timezone,
                                enabled,
                                nextRunAt,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: [
                                    jobQueueSchedules.queue,
                                    jobQueueSchedules.name,
                                ],
                                set: {
                                    kind: input.kind,
                                    payload,
                                    scheduleKind: input.schedule.kind,
                                    expression: input.schedule.expression,
                                    timezone,
                                    enabled,
                                    nextRunAt: preservedNextRunAt,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        `schedule upsert ${input.queue}/${input.name} returned no row`
                                    ),
                                })
                            )
                        }
                        return { schedule: toSchedule(row) }
                    })
                )
            })
        }

        listSchedules(
            input: JobQueueScheduleListInput
        ): ReturnType<JobQueueRepositoryShape['listSchedules']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = []
                        if (input.queue !== undefined) {
                            conditions.push(
                                eq(jobQueueSchedules.queue, input.queue)
                            )
                        }
                        const rows = yield* db
                            .select()
                            .from(jobQueueSchedules)
                            .where(and(...conditions))
                            .orderBy(asc(jobQueueSchedules.name))
                        return { items: rows.map(toSchedule) }
                    })
                )
            })
        }

        deleteSchedule(
            input: JobQueueScheduleDeleteInput
        ): ReturnType<JobQueueRepositoryShape['deleteSchedule']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(jobQueueSchedules)
                            .where(
                                and(
                                    eq(jobQueueSchedules.queue, input.queue),
                                    eq(jobQueueSchedules.name, input.name)
                                )
                            )
                            .returning({ id: jobQueueSchedules.id })
                        return { deleted: rows.length > 0 }
                    })
                )
            })
        }

        listDueSchedules(
            now: Date
        ): ReturnType<JobQueueRepositoryShape['listDueSchedules']> {
            return Effect.gen(function* () {
                const database = yield* BackgroundDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(jobQueueSchedules)
                            .where(
                                and(
                                    eq(jobQueueSchedules.enabled, true),
                                    lte(jobQueueSchedules.nextRunAt, now)
                                )
                            )
                            .orderBy(asc(jobQueueSchedules.nextRunAt))
                            .limit(DUE_SCHEDULE_LIMIT)
                        return rows.map(toSchedule)
                    })
                )
            })
        }

        materializeSchedule(input: {
            readonly schedule: JobQueueSchedule
            readonly scheduledFor: Date
            readonly nextRunAt: Date
            readonly now: Date
        }): ReturnType<JobQueueRepositoryShape['materializeSchedule']> {
            return Effect.gen(function* () {
                const database = yield* BackgroundDatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const { schedule, scheduledFor, nextRunAt, now } = input
                        const idempotencyKey = scheduleIdempotencyKey(
                            schedule.id,
                            scheduledFor
                        )
                        const inserted = yield* tx
                            .insert(jobQueueJobs)
                            .values({
                                queue: schedule.queue,
                                kind: schedule.kind,
                                payload: schedule.payload,
                                idempotencyKey,
                                scheduleId: schedule.id,
                                scheduledFor,
                                availableAt: scheduledFor,
                                priority: 0,
                                maxAttempts: 5,
                            })
                            .onConflictDoNothing({
                                target: [
                                    jobQueueJobs.queue,
                                    jobQueueJobs.idempotencyKey,
                                ],
                            })
                            .returning({ id: jobQueueJobs.id })
                        yield* tx
                            .update(jobQueueSchedules)
                            .set({
                                nextRunAt,
                                lastRunAt: now,
                                updatedAt: now,
                            })
                            .where(eq(jobQueueSchedules.id, schedule.id))
                        return inserted.length > 0
                    })
                )
            })
        }

        pruneTerminal(
            cutoff: Date,
            limit: number
        ): ReturnType<JobQueueRepositoryShape['pruneTerminal']> {
            return Effect.gen(function* () {
                const database = yield* BackgroundDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: jobQueueJobs.id })
                            .from(jobQueueJobs)
                            .where(
                                and(
                                    inArray(jobQueueJobs.status, [
                                        ...TERMINAL_STATUSES,
                                    ]),
                                    lt(jobQueueJobs.createdAt, cutoff)
                                )
                            )
                            .limit(limit)
                        if (rows.length === 0) return 0
                        const deleted = yield* db
                            .delete(jobQueueJobs)
                            .where(
                                inArray(
                                    jobQueueJobs.id,
                                    rows.map((row) => row.id)
                                )
                            )
                            .returning({ id: jobQueueJobs.id })
                        return deleted.length
                    })
                )
            })
        }
    }
}
