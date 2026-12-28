import { randomUUID } from 'node:crypto'

import {
    and,
    count,
    desc,
    eq,
    gte,
    inArray,
    lt,
    lte,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    DeploymentDeadLetterJob,
    DeploymentDeadLetterListInput,
    DeploymentQueueClaimInput,
    DeploymentQueueEnqueueInput,
    DeploymentQueueFailInput,
    DeploymentQueueHeartbeatInput,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'
import {
    databaseTransaction,
    storage,
    type DatabaseShape,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
} from '@deployer/schema/global/runtime/deployment-queue'

import type {
    ProjectLiveCount,
    ProjectLiveJobCount,
} from '../deployment-queue-concurrency/deployment-queue-concurrency'

type JobRow = typeof deploymentQueueJobs.$inferSelect
type DeadLetterRow = typeof deploymentDeadLetterJobs.$inferSelect

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

export const toQueueJob = (row: JobRow): DeploymentQueueJob => ({
    id: row.id,
    type: row.type,
    status: row.status,
    idempotencyKey: row.idempotencyKey,
    workerId: row.workerId,
    lockToken: row.lockToken,
    payload: row.payload,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    availableAt: row.availableAt.toISOString(),
    lastHeartbeatAt: iso(row.lastHeartbeatAt),
    leaseExpiresAt: iso(row.leaseExpiresAt),
    connectivityStatus:
        row.connectivityStatus as DeploymentQueueJob['connectivityStatus'],
    startedAt: iso(row.startedAt),
    completedAt: iso(row.completedAt),
    lastError: row.lastError,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toDeadLetter = (row: DeadLetterRow): DeploymentDeadLetterJob => ({
    id: row.id,
    originalJobId: row.originalJobId,
    idempotencyKey: row.idempotencyKey,
    type: row.type,
    payload: row.payload,
    reason: row.reason,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lastError: row.lastError,
    movedAt: row.movedAt.toISOString(),
    movedBy: row.movedBy,
    replayCount: row.replayCount,
    lastReplayAt: iso(row.lastReplayAt),
    metadata: row.metadata,
})

/** How soon after a lease is reaped the job can be claimed again (avoids a hot re-claim). */
export const REAPED_AVAILABLE_DELAY_MS = 1_000
/** Default delay before a retryable failure is claimable again. */
export const DEFAULT_RETRY_DELAY_MS = 5_000

export type QueueListFilters = {
    readonly type?: DeploymentQueueJob['type']
    readonly status?: DeploymentQueueJob['status']
    readonly workerId?: string
    readonly deploymentId?: string
    readonly serviceId?: string
    readonly projectId?: string
    readonly limit: number
    readonly offset: number
}

export type FailOutcome = {
    readonly job: DeploymentQueueJob
    readonly movedToDeadLetter: boolean
    readonly deadLetterJob: DeploymentDeadLetterJob | null
}

/**
 * The durable deployment queue. A worker claims rows with `FOR UPDATE SKIP LOCKED`, holds each under a
 * lease it renews, and every write that ends a claim is guarded by the worker id AND the lock token, so a
 * worker that lost its lease can never overwrite the job's new owner. Every method fails only with `StorageFailure`.
 */
export type DeploymentQueueRepositoryShape = {
    /** Idempotent on the key: the second enqueue returns the first job with `deduplicated: true`. */
    readonly enqueue: (
        input: DeploymentQueueEnqueueInput
    ) => Effect.Effect<
        { job: DeploymentQueueJob; deduplicated: boolean },
        StorageFailure
    >
    readonly claim: (
        input: DeploymentQueueClaimInput
    ) => Effect.Effect<DeploymentQueueJob[], StorageFailure>
    readonly claimByIdempotencyKey: (
        key: string,
        input: DeploymentQueueClaimInput
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    /** Null when the caller no longer holds the lease. */
    readonly heartbeat: (
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    readonly complete: (
        jobId: string,
        workerId: string,
        lockToken: string,
        result: Record<string, unknown> | undefined
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    /** Retries (re-queues) or dead-letters; null when the caller no longer holds the lease. */
    readonly fail: (
        jobId: string,
        input: DeploymentQueueFailInput
    ) => Effect.Effect<FailOutcome | null, StorageFailure>
    /** Cancels a job that has not finished; null when it is already terminal or unknown. */
    readonly cancel: (
        jobId: string,
        reason: string
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    /**
     * PROJ-089: the deployment's queued job was parked for a production approval and the
     * approval just landed. Makes the job claimable at `notBefore` when that is a future
     * time (a scheduled release), or now. Null when no queued job exists (a cascade wave
     * that has not reached this member yet).
     */
    readonly releaseApprovalHold: (
        deploymentId: string,
        notBefore?: string | null
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    /** Returns every job whose lease expired to the claimable pool and gives the released rows back. */
    readonly reapExpiredLeases: (
        now?: Date
    ) => Effect.Effect<DeploymentQueueJob[], StorageFailure>
    /**
     * DEPLOY-022: delete finished (`succeeded`/`failed`/`cancelled`) jobs created before `cutoff`, at most
     * `limit` per call. Retention is by creation time so the `(status, created_at)` index serves the scan;
     * returns how many rows it removed.
     */
    readonly pruneTerminal: (
        cutoff: Date,
        limit: number
    ) => Effect.Effect<number, StorageFailure>
    readonly findById: (
        jobId: string
    ) => Effect.Effect<DeploymentQueueJob | null, StorageFailure>
    readonly list: (
        filters: QueueListFilters
    ) => Effect.Effect<{ items: DeploymentQueueJob[]; total: number }, StorageFailure>
    readonly hasLiveJobForDeployment: (
        deploymentId: string
    ) => Effect.Effect<boolean, StorageFailure>
    /** Every queued, claimed or running job of a deployment. */
    readonly liveJobsForDeployment: (
        deploymentId: string
    ) => Effect.Effect<DeploymentQueueJob[], StorageFailure>
    /**
     * Live jobs of ONE project (`queued` + `claimed`/`running`; a claim counts as running).
     * `excludeIdempotencyKey` keeps a duplicate enqueue of the same key out of its own count, so a
     * re-enqueue of the job that filled the limit is not refused by that same job.
     */
    readonly countLiveJobsForProject: (
        projectId: string,
        excludeIdempotencyKey?: string
    ) => Effect.Effect<ProjectLiveJobCount, StorageFailure>
    /** Every project with live jobs, grouped, for the concurrency snapshot. */
    readonly listLiveProjectCounts: () => Effect.Effect<
        ProjectLiveCount[],
        StorageFailure
    >
    readonly listDeadLetters: (
        input: DeploymentDeadLetterListInput
    ) => Effect.Effect<
        { items: DeploymentDeadLetterJob[]; total: number },
        StorageFailure
    >
    readonly findDeadLetter: (
        id: string
    ) => Effect.Effect<DeploymentDeadLetterJob | null, StorageFailure>
    /** Enqueues a replay of a dead letter and bumps its counter; null when the dead letter does not exist. */
    readonly replayDeadLetter: (
        id: string,
        replay: {
            payload: DeploymentQueueJob['payload']
            availableAt?: string | undefined
            metadata: Record<string, unknown>
        }
    ) => Effect.Effect<
        { job: DeploymentQueueJob; deadLetter: DeploymentDeadLetterJob } | null,
        StorageFailure
    >
}

const LIVE_STATUSES = ['queued', 'claimed', 'running'] as const
const HELD_STATUSES = ['claimed', 'running'] as const

/** The job `jobId` while `workerId` still holds it under `lockToken`. */
const heldBy = (jobId: string, workerId: string, lockToken: string): SQL =>
    sql`${eq(deploymentQueueJobs.id, jobId)} and ${eq(deploymentQueueJobs.workerId, workerId)} and ${eq(deploymentQueueJobs.lockToken, lockToken)} and ${inArray(deploymentQueueJobs.status, [...HELD_STATUSES])}`

const claimWhere = (
    types: readonly DeploymentQueueJob['type'][] | undefined,
    now: Date
): SQL[] => {
    const conditions: SQL[] = [
        eq(deploymentQueueJobs.status, 'queued'),
        lte(deploymentQueueJobs.availableAt, now),
    ]
    if (types !== undefined && types.length > 0)
        conditions.push(inArray(deploymentQueueJobs.type, [...types]))
    return conditions
}

/**
 * The durable queue over the runtime's database handle.
 *
 * The handle is a constructor argument: the module builds the repository next to the module it belongs to
 * (`new DeploymentQueueRepository.live(database)`) and a spec hands in its own.
 */
export class DeploymentQueueRepositoryImpl implements DeploymentQueueRepositoryShape {
    constructor(private readonly database: DatabaseShape) {}

    private claimRows(
        conditions: SQL[],
        input: DeploymentQueueClaimInput,
        limit: number
    ): Effect.Effect<DeploymentQueueJob[], StorageFailure> {
        return databaseTransaction(this.database, (tx) =>
            Effect.gen(function* () {
                const now = new Date()
                const candidates = yield* tx
                    .select({ id: deploymentQueueJobs.id })
                    .from(deploymentQueueJobs)
                    .where(and(...conditions))
                    .orderBy(
                        deploymentQueueJobs.availableAt,
                        deploymentQueueJobs.createdAt
                    )
                    .limit(limit)
                    .for('update', { skipLocked: true })
                const claimed: DeploymentQueueJob[] = []
                for (const candidate of candidates) {
                    const [row] = yield* tx
                        .update(deploymentQueueJobs)
                        .set({
                            status: 'claimed',
                            workerId: input.workerId,
                            lockToken: randomUUID(),
                            ...(input.workerConnectivityStatus === undefined
                                ? {}
                                : {
                                      connectivityStatus:
                                          input.workerConnectivityStatus,
                                  }),
                            startedAt: sql`coalesce(${deploymentQueueJobs.startedAt}, ${now.toISOString()}::timestamptz)`,
                            leaseExpiresAt: new Date(
                                now.getTime() + input.leaseDurationSec * 1000
                            ),
                            updatedAt: now,
                        })
                        .where(eq(deploymentQueueJobs.id, candidate.id))
                        .returning()
                    if (row !== undefined) claimed.push(toQueueJob(row))
                }
                return claimed
            })
        )
    }

    enqueue(
        input: DeploymentQueueEnqueueInput
    ): ReturnType<DeploymentQueueRepositoryShape['enqueue']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const inserted = yield* db
                    .insert(deploymentQueueJobs)
                    .values({
                        type: input.type,
                        idempotencyKey: input.idempotencyKey,
                        payload: input.payload,
                        deploymentId: input.payload.deploymentId ?? null,
                        projectId: input.payload.projectId ?? null,
                        maxAttempts: input.maxAttempts,
                        ...(input.availableAt === undefined
                            ? {}
                            : { availableAt: new Date(input.availableAt) }),
                        metadata: input.metadata ?? null,
                    })
                    .onConflictDoNothing({
                        target: deploymentQueueJobs.idempotencyKey,
                    })
                    .returning()
                const created = inserted[0]
                if (created !== undefined)
                    return { job: toQueueJob(created), deduplicated: false }

                const existing = yield* db
                    .select()
                    .from(deploymentQueueJobs)
                    .where(
                        eq(
                            deploymentQueueJobs.idempotencyKey,
                            input.idempotencyKey
                        )
                    )
                    .limit(1)
                const row = existing[0]
                if (row === undefined)
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                `idempotency key ${input.idempotencyKey} conflicted but no row exists`
                            ),
                        })
                    )
                return { job: toQueueJob(row), deduplicated: true }
            })
        )
    }

    claim(
        input: DeploymentQueueClaimInput
    ): ReturnType<DeploymentQueueRepositoryShape['claim']> {
        return this.claimRows(
            claimWhere(input.types, new Date()),
            input,
            input.limit
        )
    }

    claimByIdempotencyKey(
        key: string,
        input: DeploymentQueueClaimInput
    ): ReturnType<DeploymentQueueRepositoryShape['claimByIdempotencyKey']> {
        return this.claimRows(
            [
                ...claimWhere(input.types, new Date()),
                eq(deploymentQueueJobs.idempotencyKey, key),
            ],
            input,
            1
        ).pipe(Effect.map((rows) => rows[0] ?? null))
    }

    heartbeat(
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ): ReturnType<DeploymentQueueRepositoryShape['heartbeat']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now = new Date()
                const [row] = yield* db
                    .update(deploymentQueueJobs)
                    .set({
                        status: 'running',
                        lastHeartbeatAt: now,
                        leaseExpiresAt: new Date(
                            now.getTime() + input.extendLeaseSec * 1000
                        ),
                        ...(input.connectivityStatus === undefined
                            ? {}
                            : { connectivityStatus: input.connectivityStatus }),
                        updatedAt: now,
                    })
                    .where(heldBy(jobId, input.workerId, input.lockToken))
                    .returning()
                return row === undefined ? null : toQueueJob(row)
            })
        )
    }

    complete(
        jobId: string,
        workerId: string,
        lockToken: string,
        result: Record<string, unknown> | undefined
    ): ReturnType<DeploymentQueueRepositoryShape['complete']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now = new Date()
                const [row] = yield* db
                    .update(deploymentQueueJobs)
                    .set({
                        status: 'succeeded',
                        completedAt: now,
                        lockToken: null,
                        leaseExpiresAt: null,
                        ...(result === undefined
                            ? {}
                            : {
                                  metadata: sql`coalesce(${deploymentQueueJobs.metadata}, '{}'::jsonb) || ${JSON.stringify({ result })}::jsonb`,
                              }),
                        updatedAt: now,
                    })
                    .where(heldBy(jobId, workerId, lockToken))
                    .returning()
                return row === undefined ? null : toQueueJob(row)
            })
        )
    }

    fail(
        jobId: string,
        input: DeploymentQueueFailInput
    ): ReturnType<DeploymentQueueRepositoryShape['fail']> {
        return databaseTransaction(this.database, (tx) =>
            Effect.gen(function* () {
                const [held] = yield* tx
                    .select()
                    .from(deploymentQueueJobs)
                    .where(heldBy(jobId, input.workerId, input.lockToken))
                    .for('update')
                if (held === undefined) return null

                const now = new Date()
                const attempts = held.attempts + 1

                if (input.retryable && attempts < held.maxAttempts) {
                    const retryAt =
                        input.retryAt === undefined
                            ? new Date(now.getTime() + DEFAULT_RETRY_DELAY_MS)
                            : new Date(input.retryAt)
                    const [row] = yield* tx
                        .update(deploymentQueueJobs)
                        .set({
                            status: 'queued',
                            attempts,
                            availableAt: retryAt,
                            lastError: input.error,
                            lockToken: null,
                            workerId: null,
                            leaseExpiresAt: null,
                            lastHeartbeatAt: null,
                            updatedAt: now,
                        })
                        .where(eq(deploymentQueueJobs.id, held.id))
                        .returning()
                    return {
                        job: toQueueJob(row ?? held),
                        movedToDeadLetter: false,
                        deadLetterJob: null,
                    }
                }

                const [failed] = yield* tx
                    .update(deploymentQueueJobs)
                    .set({
                        status: 'failed',
                        attempts,
                        lastError: input.error,
                        completedAt: now,
                        lockToken: null,
                        leaseExpiresAt: null,
                        updatedAt: now,
                    })
                    .where(eq(deploymentQueueJobs.id, held.id))
                    .returning()
                const failedRow = failed ?? held
                const [dead] = yield* tx
                    .insert(deploymentDeadLetterJobs)
                    .values({
                        originalJobId: failedRow.id,
                        idempotencyKey: failedRow.idempotencyKey,
                        type: failedRow.type,
                        payload: failedRow.payload,
                        reason: input.retryable
                            ? 'max_attempts_exceeded'
                            : 'non_retryable_error',
                        attempts: failedRow.attempts,
                        maxAttempts: failedRow.maxAttempts,
                        lastError: input.error,
                        movedBy: input.workerId,
                        metadata: failedRow.metadata,
                    })
                    .returning()
                return {
                    job: toQueueJob(failedRow),
                    movedToDeadLetter: true,
                    deadLetterJob:
                        dead === undefined ? null : toDeadLetter(dead),
                }
            })
        )
    }

    cancel(
        jobId: string,
        reason: string
    ): ReturnType<DeploymentQueueRepositoryShape['cancel']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now = new Date()
                const [row] = yield* db
                    .update(deploymentQueueJobs)
                    .set({
                        status: 'cancelled',
                        lastError: reason,
                        completedAt: now,
                        lockToken: null,
                        leaseExpiresAt: null,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(deploymentQueueJobs.id, jobId),
                            inArray(deploymentQueueJobs.status, [
                                ...LIVE_STATUSES,
                            ])
                        )
                    )
                    .returning()
                return row === undefined ? null : toQueueJob(row)
            })
        )
    }

    releaseApprovalHold(
        deploymentId: string,
        notBefore?: string | null
    ): ReturnType<DeploymentQueueRepositoryShape['releaseApprovalHold']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now = new Date()
                // A freeze release can name the moment the job becomes claimable; anything
                // absent, unparseable or already past releases it now.
                const parsed =
                    notBefore === undefined || notBefore === null
                        ? Number.NaN
                        : Date.parse(notBefore)
                const availableAt = new Date(
                    Number.isFinite(parsed)
                        ? Math.max(now.getTime(), parsed)
                        : now.getTime()
                )
                const [row] = yield* db
                    .update(deploymentQueueJobs)
                    .set({ availableAt, updatedAt: now })
                    .where(
                        and(
                            eq(deploymentQueueJobs.deploymentId, deploymentId),
                            eq(deploymentQueueJobs.status, 'queued')
                        )
                    )
                    .returning()
                return row === undefined ? null : toQueueJob(row)
            })
        )
    }

    reapExpiredLeases(
        now: Date = new Date()
    ): ReturnType<DeploymentQueueRepositoryShape['reapExpiredLeases']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .update(deploymentQueueJobs)
                    .set({
                        status: 'queued',
                        workerId: null,
                        lockToken: null,
                        leaseExpiresAt: null,
                        lastHeartbeatAt: null,
                        availableAt: new Date(
                            now.getTime() + REAPED_AVAILABLE_DELAY_MS
                        ),
                        updatedAt: now,
                    })
                    .where(
                        and(
                            inArray(deploymentQueueJobs.status, [
                                ...HELD_STATUSES,
                            ]),
                            lte(deploymentQueueJobs.leaseExpiresAt, now)
                        )
                    )
                    .returning()
                return rows.map(toQueueJob)
            })
        )
    }

    pruneTerminal(
        cutoff: Date,
        limit: number
    ): ReturnType<DeploymentQueueRepositoryShape['pruneTerminal']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const stale = yield* db
                    .select({ id: deploymentQueueJobs.id })
                    .from(deploymentQueueJobs)
                    .where(
                        and(
                            inArray(deploymentQueueJobs.status, [
                                'succeeded',
                                'failed',
                                'cancelled',
                            ]),
                            lt(deploymentQueueJobs.createdAt, cutoff)
                        )
                    )
                    .limit(limit)
                if (stale.length === 0) return 0
                const deleted = yield* db
                    .delete(deploymentQueueJobs)
                    .where(
                        inArray(
                            deploymentQueueJobs.id,
                            stale.map((row) => row.id)
                        )
                    )
                    .returning({ id: deploymentQueueJobs.id })
                return deleted.length
            })
        )
    }

    findById(
        jobId: string
    ): ReturnType<DeploymentQueueRepositoryShape['findById']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentQueueJobs)
                    .where(eq(deploymentQueueJobs.id, jobId))
                    .limit(1)
                return row === undefined ? null : toQueueJob(row)
            })
        )
    }

    list(
        filters: QueueListFilters
    ): ReturnType<DeploymentQueueRepositoryShape['list']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const conditions: SQL[] = []
                if (filters.type !== undefined)
                    conditions.push(eq(deploymentQueueJobs.type, filters.type))
                if (filters.status !== undefined)
                    conditions.push(
                        eq(deploymentQueueJobs.status, filters.status)
                    )
                if (filters.workerId !== undefined)
                    conditions.push(
                        eq(deploymentQueueJobs.workerId, filters.workerId)
                    )
                if (filters.deploymentId !== undefined)
                    conditions.push(
                        eq(
                            deploymentQueueJobs.deploymentId,
                            filters.deploymentId
                        )
                    )
                if (filters.serviceId !== undefined)
                    conditions.push(
                        sql`${deploymentQueueJobs.payload}->>'serviceId' = ${filters.serviceId}`
                    )
                if (filters.projectId !== undefined)
                    conditions.push(
                        eq(deploymentQueueJobs.projectId, filters.projectId)
                    )
                const where =
                    conditions.length === 0 ? undefined : and(...conditions)
                const [rows, totals] = yield* Effect.all(
                    [
                        db
                            .select()
                            .from(deploymentQueueJobs)
                            .where(where)
                            .orderBy(desc(deploymentQueueJobs.createdAt))
                            .limit(filters.limit)
                            .offset(filters.offset),
                        db
                            .select({ value: count() })
                            .from(deploymentQueueJobs)
                            .where(where),
                    ],
                    // Sequential: both queries share this database context; never run
                    // concurrent statements on one checked-out connection.
                    { concurrency: 1 }
                )
                return {
                    items: rows.map(toQueueJob),
                    total: totals[0]?.value ?? 0,
                }
            })
        )
    }

    hasLiveJobForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentQueueRepositoryShape['hasLiveJobForDeployment']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select({ id: deploymentQueueJobs.id })
                    .from(deploymentQueueJobs)
                    .where(
                        and(
                            eq(deploymentQueueJobs.deploymentId, deploymentId),
                            inArray(deploymentQueueJobs.status, [
                                ...LIVE_STATUSES,
                            ])
                        )
                    )
                    .limit(1)
                return row !== undefined
            })
        )
    }

    liveJobsForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentQueueRepositoryShape['liveJobsForDeployment']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(deploymentQueueJobs)
                    .where(
                        and(
                            eq(deploymentQueueJobs.deploymentId, deploymentId),
                            inArray(deploymentQueueJobs.status, [
                                ...LIVE_STATUSES,
                            ])
                        )
                    )
                return rows.map(toQueueJob)
            })
        )
    }

    countLiveJobsForProject(
        projectId: string,
        excludeIdempotencyKey?: string
    ): ReturnType<DeploymentQueueRepositoryShape['countLiveJobsForProject']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const conditions: SQL[] = [
                    inArray(deploymentQueueJobs.status, [...LIVE_STATUSES]),
                    eq(deploymentQueueJobs.projectId, projectId),
                ]
                if (excludeIdempotencyKey !== undefined)
                    conditions.push(
                        sql`${deploymentQueueJobs.idempotencyKey} <> ${excludeIdempotencyKey}`
                    )
                const rows = yield* db
                    .select({
                        status: deploymentQueueJobs.status,
                        value: count(),
                    })
                    .from(deploymentQueueJobs)
                    .where(and(...conditions))
                    .groupBy(deploymentQueueJobs.status)
                let queued = 0
                let running = 0
                for (const row of rows) {
                    if (row.status === 'queued') queued += row.value
                    else running += row.value
                }
                return { queued, running, total: queued + running }
            })
        )
    }

    listLiveProjectCounts(): ReturnType<
        DeploymentQueueRepositoryShape['listLiveProjectCounts']
    > {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const projectId = deploymentQueueJobs.projectId
                const serviceId = sql<
                    string | null
                >`${deploymentQueueJobs.payload}->>'serviceId'`
                const rows = yield* db
                    .select({
                        projectId,
                        serviceId,
                        status: deploymentQueueJobs.status,
                        value: count(),
                    })
                    .from(deploymentQueueJobs)
                    .where(
                        inArray(deploymentQueueJobs.status, [...LIVE_STATUSES])
                    )
                    .groupBy(projectId, serviceId, deploymentQueueJobs.status)
                const counts = new Map<
                    string,
                    {
                        projectId: string
                        serviceId?: string
                        queued: number
                        running: number
                    }
                >()
                for (const row of rows) {
                    const id = row.projectId
                    if (id === null || id.length === 0) continue
                    const entry = counts.get(id) ?? {
                        projectId: id,
                        serviceId: undefined,
                        queued: 0,
                        running: 0,
                    }
                    if (
                        entry.serviceId === undefined &&
                        row.serviceId !== null &&
                        row.serviceId.length > 0
                    )
                        entry.serviceId = row.serviceId
                    if (row.status === 'queued') entry.queued += row.value
                    else entry.running += row.value
                    counts.set(id, entry)
                }
                return [...counts.values()]
            })
        )
    }

    listDeadLetters(
        input: DeploymentDeadLetterListInput
    ): ReturnType<DeploymentQueueRepositoryShape['listDeadLetters']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const conditions: SQL[] = []
                if (input.type !== undefined)
                    conditions.push(
                        eq(deploymentDeadLetterJobs.type, input.type)
                    )
                if (input.reason !== undefined)
                    conditions.push(
                        eq(deploymentDeadLetterJobs.reason, input.reason)
                    )
                if (input.from !== undefined)
                    conditions.push(
                        gte(
                            deploymentDeadLetterJobs.movedAt,
                            new Date(input.from)
                        )
                    )
                if (input.to !== undefined)
                    conditions.push(
                        lte(
                            deploymentDeadLetterJobs.movedAt,
                            new Date(input.to)
                        )
                    )
                const where =
                    conditions.length === 0 ? undefined : and(...conditions)
                const [rows, totals] = yield* Effect.all(
                    [
                        db
                            .select()
                            .from(deploymentDeadLetterJobs)
                            .where(where)
                            .orderBy(desc(deploymentDeadLetterJobs.movedAt))
                            .limit(input.limit)
                            .offset(input.offset),
                        db
                            .select({ value: count() })
                            .from(deploymentDeadLetterJobs)
                            .where(where),
                    ],
                    { concurrency: 1 }
                )
                return {
                    items: rows.map(toDeadLetter),
                    total: totals[0]?.value ?? 0,
                }
            })
        )
    }

    findDeadLetter(
        id: string
    ): ReturnType<DeploymentQueueRepositoryShape['findDeadLetter']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentDeadLetterJobs)
                    .where(eq(deploymentDeadLetterJobs.id, id))
                    .limit(1)
                return row === undefined ? null : toDeadLetter(row)
            })
        )
    }

    replayDeadLetter(
        id: string,
        replay: {
            payload: DeploymentQueueJob['payload']
            availableAt?: string | undefined
            metadata: Record<string, unknown>
        }
    ): ReturnType<DeploymentQueueRepositoryShape['replayDeadLetter']> {
        return databaseTransaction(this.database, (tx) =>
            Effect.gen(function* () {
                const [dead] = yield* tx
                    .select()
                    .from(deploymentDeadLetterJobs)
                    .where(eq(deploymentDeadLetterJobs.id, id))
                    .for('update')
                if (dead === undefined) return null
                const [created] = yield* tx
                    .insert(deploymentQueueJobs)
                    .values({
                        type: dead.type,
                        idempotencyKey: `${dead.idempotencyKey}:replay:${String(dead.replayCount + 1)}`,
                        payload: replay.payload,
                        deploymentId: replay.payload.deploymentId ?? null,
                        projectId: replay.payload.projectId ?? null,
                        maxAttempts: dead.maxAttempts,
                        ...(replay.availableAt === undefined
                            ? {}
                            : {
                                  availableAt: new Date(replay.availableAt),
                              }),
                        metadata: replay.metadata,
                    })
                    .returning()
                const [updated] = yield* tx
                    .update(deploymentDeadLetterJobs)
                    .set({
                        replayCount: dead.replayCount + 1,
                        lastReplayAt: new Date(),
                    })
                    .where(eq(deploymentDeadLetterJobs.id, id))
                    .returning()
                if (created === undefined || updated === undefined)
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'dead-letter replay wrote no row'
                            ),
                        })
                    )
                return {
                    job: toQueueJob(created),
                    deadLetter: toDeadLetter(updated),
                }
            })
        )
    }
}

export class DeploymentQueueRepository extends Context.Service<
    DeploymentQueueRepository,
    DeploymentQueueRepositoryShape
>()('runtime/DeploymentQueueRepository') {
    static readonly live = DeploymentQueueRepositoryImpl
}
