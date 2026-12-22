import { Context, Effect, Result } from 'effect'

import {
    RUNTIME_JOB_PAYLOAD_MAX_BYTES,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobsListQuerySchema,
    type RuntimeJob,
    type RuntimeJobsList,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03Error,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import {
    RuntimeAppG04PayloadTooLargeError,
    type RuntimeAppG04ServiceError,
} from './runtime-app.g04.errors'
import { emitInternalEvent } from './runtime-app.g04.events'
import {
    recordG04Audit,
    RuntimeAppG04Repository,
    type RuntimeAppG04RepositoryShape,
} from './runtime-app.g04.repository'
import {
    RUNTIME_JOB_LEASE_DEFAULT_MS,
    canonicalJson,
    decodeJobsCursor,
    encodeJobsCursor,
    eventScopeFromClaims,
    eventScopeFromJob,
    randomId,
    toRuntimeJob,
    type RuntimeJobRecord,
} from './runtime-app.g04.rules'
import { sanitizeJobError, syntheticJobClaims } from './runtime-app.jobs.rules'

export type RuntimeAppJobsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppJobsRequirements =
    RuntimeAppG04Config | RuntimeAppG04Repository

export type RuntimeAppJobsServiceShape = {
    readonly enqueue: (
        claims: WorkloadAssertionClaims,
        input: unknown,
        options?: { readonly idempotencyKey?: string | null }
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: unknown
    ) => Effect.Effect<
        RuntimeJobsList,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly get: (
        claims: WorkloadAssertionClaims,
        jobId: string
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly cancel: (
        claims: WorkloadAssertionClaims,
        jobId: string
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly await: (
        claims: WorkloadAssertionClaims,
        jobId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly claim: (
        workerId: string,
        options?: { readonly now?: Date; readonly leaseMs?: number }
    ) => Effect.Effect<
        RuntimeJob | null,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly heartbeat: (
        jobId: string,
        workerId: string,
        options?: { readonly now?: Date; readonly leaseMs?: number }
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly complete: (
        jobId: string,
        workerId: string,
        result: unknown,
        options?: { readonly now?: Date }
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly fail: (
        jobId: string,
        workerId: string,
        error: string,
        options?: {
            readonly now?: Date
            readonly permanent?: boolean
            readonly backoffBaseMs?: number
            readonly backoffMaxMs?: number
            readonly result?: unknown
        }
    ) => Effect.Effect<
        RuntimeJob,
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly recoverExpiredLeases: (
        now?: Date,
        options?: {
            readonly limit?: number
            readonly backoffBaseMs?: number
            readonly backoffMaxMs?: number
        }
    ) => Effect.Effect<
        RuntimeJob[],
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
    readonly expireJobs: (
        now?: Date,
        options?: { readonly limit?: number }
    ) => Effect.Effect<
        RuntimeJob[],
        RuntimeAppG04ServiceError,
        RuntimeAppJobsRequirements
    >
}

function storeCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: () =>
            new RuntimeAppG03UnavailableError('runtime_store_unavailable'),
    })
}

class JobWaitSignal {
    private pending = false
    private waiter: ((active: boolean) => void) | null = null
    private disposed = false
    notify(): void {
        if (this.disposed) return
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(true)
            return
        }
        this.pending = true
    }
    wait(): Promise<boolean> {
        if (this.disposed) return Promise.resolve(false)
        if (this.pending) {
            this.pending = false
            return Promise.resolve(true)
        }
        return new Promise((resolve) => {
            this.waiter = resolve
        })
    }
    dispose(): void {
        this.disposed = true
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(false)
        }
    }
}

function isTerminal(job: RuntimeJobRecord): boolean {
    return (
        job.status === 'completed' ||
        job.status === 'failed' ||
        job.status === 'cancelled'
    )
}

function payloadTooLarge(payload: Record<string, unknown>): boolean {
    return (
        Buffer.byteLength(canonicalJson(payload), 'utf8') >
        RUNTIME_JOB_PAYLOAD_MAX_BYTES
    )
}

/**
 * Runtime-app G04 jobs service: durable queue, idempotent enqueue, bounded
 * notify-based await, worker lease/claim/heartbeat/complete/fail protocol,
 * expiry recovery, cancellation and internal transition events.
 */
export class RuntimeAppJobsService extends Context.Service<
    RuntimeAppJobsService,
    RuntimeAppJobsServiceShape
>()('runtime/RuntimeAppJobsService') {
    static readonly live = class RuntimeAppJobsServiceImpl implements RuntimeAppJobsServiceShape {
        private readonly nowOverride: (() => Date) | undefined

        constructor(options: RuntimeAppJobsServiceOptions = {}) {
            this.nowOverride = options.now
        }

        private now(config: { readonly now?: () => Date }): Date {
            return (this.nowOverride ?? config.now ?? (() => new Date()))()
        }

        private audit(
            repository: Pick<RuntimeAppG04RepositoryShape, 'recordAudit'>,
            claims: WorkloadAssertionClaims,
            action: string,
            outcome: 'allowed' | 'denied' | 'failed',
            resourceId?: string | null,
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                recordG04Audit(repository, {
                    claims,
                    action,
                    resourceType: 'runtime_job',
                    resourceId: resourceId ?? null,
                    outcome,
                    reason: reason ?? null,
                    metadata: metadata ?? null,
                })
            )
        }

        private expireIfDue(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeJobRecord,
            now: Date
        ): Effect.Effect<RuntimeJobRecord, RuntimeAppG03UnavailableError> {
            const active = row.status === 'queued' || row.status === 'leased'
            if (!active || row.expiresAt.getTime() > now.getTime()) {
                return Effect.succeed(row)
            }
            return Effect.gen({ self: this }, function* () {
                const updated =
                    repository.expireJobIfDue !== undefined
                        ? yield* storeCall(() => {
                              if (
                                  repository.expireJobIfDue === undefined
                              ) {
                                  return Promise.reject(
                                      new Error('expireJobIfDue unavailable')
                                  )
                              }
                              return repository.expireJobIfDue({
                                  jobId: row.id,
                                  now,
                              })
                          })
                        : yield* Effect.gen(function* () {
                              yield* storeCall(() =>
                                  repository.markOpenAttempts(row.id, {
                                      status: 'expired',
                                      finishedAt: now,
                                      error: 'ttl_expired',
                                  })
                              )
                              return yield* storeCall(() =>
                                  repository.updateJob(null, row.id, {
                                      status: 'failed',
                                      error: 'ttl_expired',
                                      leaseOwner: null,
                                      leaseExpiresAt: null,
                                      heartbeatAt: null,
                                      completedAt: now,
                                      updatedAt: now,
                                  })
                              )
                          })
                if (updated === null) {
                    const current = yield* storeCall(() =>
                        repository.getJobById(row.id)
                    )
                    return current ?? row
                }
                if (
                    updated.status === 'failed' &&
                    updated.error === 'ttl_expired'
                ) {
                    const claims = syntheticJobClaims(updated)
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.expire',
                        'allowed',
                        updated.id,
                        'ttl_expired',
                        {
                            jobId: updated.id,
                            attempts: updated.attempts,
                        }
                    )
                    yield* Effect.promise(() =>
                        emitInternalEvent(
                            repository,
                            eventScopeFromJob(updated),
                            {
                                eventId: `job:${updated.id}:failed:ttl:${String(updated.attempts)}`,
                                type: 'app.job.failed',
                                category: 'job',
                                source: 'job',
                                payload: {
                                    jobId: updated.id,
                                    attempts: updated.attempts,
                                    retry: false,
                                    error: 'ttl_expired',
                                },
                                publishedAt: now,
                            }
                        )
                    )
                }
                return updated
            })
        }

        private cancelRefusal(
            repository: Pick<
                RuntimeAppG04RepositoryShape,
                'recordAudit' | 'getJob'
            >,
            claims: WorkloadAssertionClaims,
            jobId: string,
            current: RuntimeJobRecord | null
        ): Effect.Effect<RuntimeJob, RuntimeAppG04ServiceError> {
            return Effect.gen({ self: this }, function* () {
                if (current === null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.cancel',
                        'denied',
                        jobId,
                        'job_not_found'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'job_not_found',
                            'Job not found'
                        )
                    )
                }
                if (current.status === 'cancelled') {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.cancel',
                        'allowed',
                        jobId,
                        null,
                        { replayed: true }
                    )
                    return toRuntimeJob(current)
                }
                if (current.status === 'completed') {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.cancel',
                        'denied',
                        jobId,
                        'job_already_completed'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'job_already_completed',
                            'Job already completed'
                        )
                    )
                }
                if (current.status === 'failed') {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.cancel',
                        'denied',
                        jobId,
                        'job_already_failed'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'job_already_failed',
                            'Job already failed'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.cancel',
                    'denied',
                    jobId,
                    'job_not_cancellable'
                )
                return yield* Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'job_not_cancellable',
                        'Job is no longer cancellable'
                    )
                )
            })
        }

        enqueue(
            claims: WorkloadAssertionClaims,
            input: unknown,
            options?: { readonly idempotencyKey?: string | null }
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeJobEnqueueInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid job enqueue input'
                        )
                    )
                }
                const body = parsed.data
                if (payloadTooLarge(body.payload)) {
                    return yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'jobs.create',
                            resourceType: 'runtime_job',
                            outcome: 'failed',
                            reason: 'payload_too_large',
                        })
                    ).pipe(
                        Effect.flatMap(() =>
                            Effect.fail(
                                new RuntimeAppG04PayloadTooLargeError(
                                    'payload_too_large',
                                    `Job payload exceeds ${String(RUNTIME_JOB_PAYLOAD_MAX_BYTES)} bytes`
                                )
                            )
                        )
                    )
                }
                const idempotencyKey =
                    typeof options?.idempotencyKey === 'string' &&
                    options.idempotencyKey.trim() !== ''
                        ? options.idempotencyKey.trim()
                        : null
                if (idempotencyKey !== null) {
                    const existing = yield* storeCall(() =>
                        repository.findJobByIdempotencyKey(
                            claims,
                            idempotencyKey
                        )
                    )
                    if (existing !== null) {
                        const same =
                            existing.name === body.name &&
                            canonicalJson(existing.payload) ===
                                canonicalJson(body.payload)
                        if (!same) {
                            yield* this.audit(
                                repository,
                                claims,
                                'jobs.create',
                                'denied',
                                existing.id,
                                'idempotency_conflict'
                            )
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'Idempotency key was used with a different job request'
                                )
                            )
                        }
                        yield* this.audit(
                            repository,
                            claims,
                            'jobs.create',
                            'allowed',
                            existing.id,
                            null,
                            { replayed: true }
                        )
                        return toRuntimeJob(existing)
                    }
                }
                const jobId = randomId()
                const row: RuntimeJobRecord = {
                    id: jobId,
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    nodeId: claims.node,
                    name: body.name,
                    payload: body.payload,
                    idempotencyKey,
                    status: 'queued',
                    attempts: 0,
                    maxAttempts: body.maxAttempts,
                    timeoutMs: body.timeoutMs,
                    ttlSeconds: body.ttlSeconds,
                    runAt: now,
                    expiresAt: new Date(now.getTime() + body.ttlSeconds * 1000),
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    heartbeatAt: null,
                    result: null,
                    error: null,
                    cancelledAt: null,
                    completedAt: null,
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* Effect.result(
                    storeCall(() => repository.insertJob(row))
                )
                if (Result.isFailure(inserted)) {
                    if (idempotencyKey === null) {
                        return yield* Effect.fail(inserted.failure)
                    }
                    const existing = yield* storeCall(() =>
                        repository.findJobByIdempotencyKey(
                            claims,
                            idempotencyKey
                        )
                    )
                    if (existing === null) {
                        return yield* Effect.fail(inserted.failure)
                    }
                    const same =
                        existing.name === body.name &&
                        canonicalJson(existing.payload) ===
                            canonicalJson(body.payload)
                    if (!same) {
                        return yield* Effect.fail(
                            new RuntimeAppG03ConflictError(
                                'idempotency_conflict',
                                'Idempotency key was used with a different job request'
                            )
                        )
                    }
                    return toRuntimeJob(existing)
                }
                const saved = inserted.success
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.create',
                    'allowed',
                    jobId,
                    null,
                    {
                        name: row.name,
                        maxAttempts: row.maxAttempts,
                    }
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        eventScopeFromClaims(claims),
                        {
                            eventId: `job:${jobId}:queued`,
                            type: 'app.job.queued',
                            category: 'job',
                            source: 'job',
                            payload: {
                                jobId,
                                name: row.name,
                                maxAttempts: row.maxAttempts,
                                timeoutMs: row.timeoutMs,
                            },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeJob(saved)
            })
        }

        list(
            claims: WorkloadAssertionClaims,
            query: unknown
        ): Effect.Effect<
            RuntimeJobsList,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeJobsListQuerySchema.safeParse(query ?? {})
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid jobs list query'
                        )
                    )
                }
                const q = parsed.data
                let offset = 0
                if (q.cursor !== undefined) {
                    const decoded = decodeJobsCursor(q.cursor)
                    if (decoded === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_cursor',
                                'Malformed jobs cursor'
                            )
                        )
                    }
                    offset = decoded
                }
                const rows = yield* storeCall(() =>
                    repository.listJobs(claims, {
                        status: q.status,
                        limit: q.limit + 1,
                        offset,
                    })
                )
                const truncated = rows.length > q.limit
                const page = rows.slice(0, q.limit)
                const jobs: RuntimeJob[] = []
                for (const row of page) {
                    const current = yield* this.expireIfDue(
                        repository,
                        row,
                        now
                    )
                    jobs.push(toRuntimeJob(current))
                }
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.list',
                    'allowed',
                    null,
                    null,
                    {
                        count: jobs.length,
                        status: q.status ?? null,
                    }
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    jobs,
                    nextCursor: truncated
                        ? encodeJobsCursor(offset + q.limit)
                        : null,
                    truncated,
                    generatedAt: now.toISOString(),
                }
            })
        }

        get(
            claims: WorkloadAssertionClaims,
            jobId: string
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getJob(claims, jobId)
                )
                if (row === null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.get',
                        'denied',
                        jobId,
                        'job_not_found'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'job_not_found',
                            'Job not found'
                        )
                    )
                }
                const current = yield* this.expireIfDue(repository, row, now)
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.get',
                    'allowed',
                    jobId
                )
                return toRuntimeJob(current)
            })
        }

        cancel(
            claims: WorkloadAssertionClaims,
            jobId: string
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                let finalRow: RuntimeJobRecord | null = null
                if (repository.cancelJobIfActive !== undefined) {
                    finalRow = yield* storeCall(() => {
                        if (repository.cancelJobIfActive === undefined) {
                            return Promise.reject(
                                new Error('cancelJobIfActive unavailable')
                            )
                        }
                        return repository.cancelJobIfActive({
                            jobId,
                            claims,
                            now,
                        })
                    })
                    if (finalRow === null) {
                        const current = yield* storeCall(() =>
                            repository.getJob(claims, jobId)
                        )
                        return yield* this.cancelRefusal(
                            repository,
                            claims,
                            jobId,
                            current
                        )
                    }
                } else {
                    const row = yield* storeCall(() =>
                        repository.getJob(claims, jobId)
                    )
                    if (
                        row === null ||
                        row.status === 'cancelled' ||
                        row.status === 'completed' ||
                        row.status === 'failed'
                    ) {
                        return yield* this.cancelRefusal(
                            repository,
                            claims,
                            jobId,
                            row
                        )
                    }
                    const updated = yield* storeCall(() =>
                        repository.updateJob(claims, jobId, {
                            status: 'cancelled',
                            cancelledAt: now,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: now,
                        })
                    )
                    if (updated === null) {
                        const current = yield* storeCall(() =>
                            repository.getJob(claims, jobId)
                        )
                        return yield* this.cancelRefusal(
                            repository,
                            claims,
                            jobId,
                            current
                        )
                    }
                    yield* storeCall(() =>
                        repository.markOpenAttempts(jobId, {
                            status: 'stale',
                            finishedAt: now,
                            error: 'cancelled',
                        })
                    )
                    finalRow = updated
                }
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.cancel',
                    'allowed',
                    jobId
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        eventScopeFromJob(finalRow),
                        {
                            eventId: `job:${jobId}:cancelled`,
                            type: 'app.job.cancelled',
                            category: 'job',
                            source: 'job',
                            payload: { jobId, name: finalRow.name },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeJob(finalRow)
            })
        }

        await(
            claims: WorkloadAssertionClaims,
            jobId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const parsed = runtimeJobAwaitInputSchema.safeParse(input ?? {})
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid job await input'
                        )
                    )
                }
                const timeoutMs = parsed.data.timeoutMs
                const initial = yield* storeCall(() =>
                    repository.getJob(claims, jobId)
                )
                if (initial === null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.await',
                        'denied',
                        jobId,
                        'job_not_found'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'job_not_found',
                            'Job not found'
                        )
                    )
                }
                if (isTerminal(initial)) {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.await',
                        'allowed',
                        jobId,
                        null,
                        {
                            immediate: true,
                        }
                    )
                    return toRuntimeJob(initial)
                }
                const waited = yield* Effect.tryPromise({
                    try: async (): Promise<
                        | {
                              readonly kind: 'done'
                              readonly row: RuntimeJobRecord
                          }
                        | { readonly kind: 'timeout' }
                    > => {
                        const signal = new JobWaitSignal()
                        let close: (() => Promise<void>) | null = null
                        const startedAt = Date.now()
                        try {
                            try {
                                close = await repository.listenJobChanges(() => { signal.notify(); }
                                )
                            } catch {
                                throw new RuntimeAppG03UnavailableError(
                                    'job_await_unavailable',
                                    'Job await notifications are unavailable'
                                )
                            }
                            for (;;) {
                                const current = await repository.getJob(
                                    claims,
                                    jobId
                                )
                                if (current === null) {
                                    throw new RuntimeAppG03NotFoundError(
                                        'job_not_found',
                                        'Job not found'
                                    )
                                }
                                if (isTerminal(current)) {
                                    return { kind: 'done', row: current }
                                }
                                const currentNow = this.now(config)
                                if (
                                    current.expiresAt.getTime() <=
                                    currentNow.getTime()
                                ) {
                                    const expired = await Effect.runPromise(
                                        this.expireIfDue(
                                            repository,
                                            current,
                                            currentNow
                                        )
                                    )
                                    return { kind: 'done', row: expired }
                                }
                                const remaining =
                                    timeoutMs - (Date.now() - startedAt)
                                if (remaining <= 0) return { kind: 'timeout' }
                                const outcome = await Promise.race([
                                    signal
                                        .wait()
                                        .then((active) =>
                                            active ? 'notify' : 'disposed'
                                        ),
                                    new Promise<'timeout'>((resolve) =>
                                        setTimeout(
                                            () => { resolve('timeout'); },
                                            remaining
                                        )
                                    ),
                                ])
                                if (outcome !== 'notify') {
                                    return { kind: 'timeout' }
                                }
                            }
                        } finally {
                            signal.dispose()
                            if (close !== null) {
                                await close().catch(() => undefined)
                            }
                        }
                    },
                    catch: (cause) =>
                        cause instanceof RuntimeAppG03Error
                            ? cause
                            : new RuntimeAppG03UnavailableError(
                                  'runtime_store_unavailable'
                              ),
                })
                if (waited.kind === 'done') {
                    yield* this.audit(
                        repository,
                        claims,
                        'jobs.await',
                        'allowed',
                        jobId
                    )
                    return toRuntimeJob(waited.row)
                }
                yield* this.audit(
                    repository,
                    claims,
                    'jobs.await',
                    'failed',
                    jobId,
                    'job_await_timeout'
                )
                return yield* Effect.fail(
                    new RuntimeAppG03PreconditionError(
                        'job_await_timeout',
                        'Timed out waiting for job completion',
                        { jobId, timeoutMs }
                    )
                )
            })
        }

        claim(
            workerId: string,
            options?: { readonly now?: Date; readonly leaseMs?: number }
        ): Effect.Effect<
            RuntimeJob | null,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = options?.now ?? this.now(config)
                const leaseMs = options?.leaseMs ?? RUNTIME_JOB_LEASE_DEFAULT_MS
                const row = yield* storeCall(() =>
                    repository.claimNextJob({ workerId, now, leaseMs })
                )
                return row === null ? null : toRuntimeJob(row)
            })
        }

        heartbeat(
            jobId: string,
            workerId: string,
            options?: { readonly now?: Date; readonly leaseMs?: number }
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = options?.now ?? this.now(config)
                const leaseMs = options?.leaseMs ?? RUNTIME_JOB_LEASE_DEFAULT_MS
                const row = yield* storeCall(() =>
                    repository.heartbeatJob({ jobId, workerId, now, leaseMs })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'lease_lost',
                            'Job lease is no longer held by this worker'
                        )
                    )
                }
                return toRuntimeJob(row)
            })
        }

        complete(
            jobId: string,
            workerId: string,
            result: unknown,
            options?: { readonly now?: Date }
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = options?.now ?? this.now(config)
                const row = yield* storeCall(() =>
                    repository.completeJob({ jobId, workerId, now, result })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'stale_worker_result',
                            'Worker does not hold the current lease for this job'
                        )
                    )
                }
                yield* Effect.promise(() =>
                    emitInternalEvent(repository, eventScopeFromJob(row), {
                        eventId: `job:${jobId}:completed:${String(row.attempts)}`,
                        type: 'app.job.completed',
                        category: 'job',
                        source: 'job',
                        payload: {
                            jobId,
                            name: row.name,
                            attempts: row.attempts,
                        },
                        publishedAt: now,
                    })
                )
                return toRuntimeJob(row)
            })
        }

        fail(
            jobId: string,
            workerId: string,
            error: string,
            options?: {
                readonly now?: Date
                readonly permanent?: boolean
                readonly backoffBaseMs?: number
                readonly backoffMaxMs?: number
                readonly result?: unknown
            }
        ): Effect.Effect<
            RuntimeJob,
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = options?.now ?? this.now(config)
                const row = yield* storeCall(() =>
                    repository.failJob({
                        jobId,
                        workerId,
                        now,
                        error,
                        permanent: options?.permanent,
                        backoffBaseMs: options?.backoffBaseMs,
                        backoffMaxMs: options?.backoffMaxMs,
                        result: options?.result,
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'stale_worker_result',
                            'Worker does not hold the current lease for this job'
                        )
                    )
                }
                const retry = row.status === 'queued'
                yield* Effect.promise(() =>
                    emitInternalEvent(repository, eventScopeFromJob(row), {
                        eventId: `job:${jobId}:${retry ? 'retried' : 'failed'}:${String(row.attempts)}`,
                        type: retry ? 'app.job.retried' : 'app.job.failed',
                        category: 'job',
                        source: 'job',
                        payload: {
                            jobId,
                            name: row.name,
                            attempts: row.attempts,
                            retry,
                            error: sanitizeJobError(error, 200),
                        },
                        publishedAt: now,
                    })
                )
                return toRuntimeJob(row)
            })
        }

        recoverExpiredLeases(
            nowInput?: Date,
            options?: {
                readonly limit?: number
                readonly backoffBaseMs?: number
                readonly backoffMaxMs?: number
            }
        ): Effect.Effect<
            RuntimeJob[],
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const rows = yield* storeCall(() =>
                    repository.recoverExpiredLeases(now, options)
                )
                for (const row of rows) {
                    const retry = row.status === 'queued'
                    yield* Effect.promise(() =>
                        emitInternalEvent(repository, eventScopeFromJob(row), {
                            eventId: `job:${row.id}:${retry ? 'retried' : 'failed'}:lease:${String(row.attempts)}`,
                            type: retry ? 'app.job.retried' : 'app.job.failed',
                            category: 'job',
                            source: 'job',
                            payload: {
                                jobId: row.id,
                                attempts: row.attempts,
                                retry,
                                error: row.error ?? 'lease_expired',
                            },
                            publishedAt: now,
                        })
                    )
                }
                return rows.map(toRuntimeJob)
            })
        }

        expireJobs(
            nowInput?: Date,
            options?: { readonly limit?: number }
        ): Effect.Effect<
            RuntimeJob[],
            RuntimeAppG04ServiceError,
            RuntimeAppJobsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const rows = yield* storeCall(() =>
                    repository.expireJobs(now, options?.limit)
                )
                for (const row of rows) {
                    yield* Effect.promise(() =>
                        emitInternalEvent(repository, eventScopeFromJob(row), {
                            eventId: `job:${row.id}:failed:ttl:${String(row.attempts)}`,
                            type: 'app.job.failed',
                            category: 'job',
                            source: 'job',
                            payload: {
                                jobId: row.id,
                                attempts: row.attempts,
                                retry: false,
                                error: 'ttl_expired',
                            },
                            publishedAt: now,
                        })
                    )
                }
                return rows.map(toRuntimeJob)
            })
        }
    }
}
