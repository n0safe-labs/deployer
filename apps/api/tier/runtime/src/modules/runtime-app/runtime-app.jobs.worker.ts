import { randomUUID } from 'node:crypto'

import {
    Cause,
    Context,
    Duration,
    Effect,
    Option,
    Result,
    Schedule,
} from 'effect'

import { LeaseLost } from '../deployment/queue/worker/job-runner'

import {
    ProcessEnginePort,
    type ProcessEnginePortShape,
} from './runtime-app.g04.engine'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import {
    RuntimeAppG04Repository,
    recordG04Audit,
    type RuntimeAppG04RepositoryShape,
} from './runtime-app.g04.repository'
import type {
    RuntimeAppG04ConfigShape,
    RuntimeJobRecord,
} from './runtime-app.g04.rules'
import { executeRuntimeAppJob } from './runtime-app.jobs.executors'
import {
    JobNodeAdminTransportPort,
    liveJobNodeAdminTransportPort,
    type JobNodeAdminTransportPortShape,
} from './runtime-app.jobs.node-transport'
import {
    ExecutorFailure,
    JOB_EXECUTOR_MANUAL_PATH,
    RUNTIME_JOB_BACKOFF_BASE_DEFAULT_MS,
    RUNTIME_JOB_BACKOFF_MAX_DEFAULT_MS,
    executorFailureErrorString,
    executorFailureResult,
    sanitizeJobError,
    scheduleJobPayloadFor,
    syntheticJobClaims,
} from './runtime-app.jobs.rules'
import {
    RuntimeAppJobsService,
    type RuntimeAppJobsServiceShape,
} from './runtime-app.jobs.service'

export const RUNTIME_APP_JOBS_WORKER_DEFAULTS = {
    intervalMs: 5_000,
    concurrency: 4,
    concurrencyMax: 32,
    batchSize: 20,
    batchSizeMax: 100,
    leaseMs: 30_000,
    backoffBaseMs: RUNTIME_JOB_BACKOFF_BASE_DEFAULT_MS,
    backoffMaxMs: RUNTIME_JOB_BACKOFF_MAX_DEFAULT_MS,
} as const

export type RuntimeAppJobsWorkerConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly concurrency: number
    readonly batchSize: number
    readonly leaseMs: number
    readonly heartbeatMs: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
}

const trimmed = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const result = value.trim()
    return result.length > 0 ? result : undefined
}

const boundedPositiveInt = (
    value: string | undefined,
    fallback: number,
    max: number,
    min = 1
): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback
    return Math.min(Math.max(parsed, min), Math.max(min, max))
}

/** Resolve worker env config; invalid values fall back safely. */
export function resolveRuntimeAppJobsWorkerConfig(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- worker environment read, not a build input
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppJobsWorkerConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_JOBS_WORKER_ENABLED)
    const leaseMs = boundedPositiveInt(
        env.RUNTIME_APP_JOBS_WORKER_LEASE_MS,
        RUNTIME_APP_JOBS_WORKER_DEFAULTS.leaseMs,
        3_600_000
    )
    const heartbeatDefault = Math.max(100, Math.floor(leaseMs / 3))
    const heartbeatConfigured = boundedPositiveInt(
        env.RUNTIME_APP_JOBS_WORKER_HEARTBEAT_MS,
        heartbeatDefault,
        Math.max(leaseMs, heartbeatDefault),
        100
    )
    const backoffBaseMs = boundedPositiveInt(
        env.RUNTIME_APP_JOBS_BACKOFF_BASE_MS,
        RUNTIME_APP_JOBS_WORKER_DEFAULTS.backoffBaseMs,
        3_600_000
    )
    const backoffMaxMs = boundedPositiveInt(
        env.RUNTIME_APP_JOBS_BACKOFF_MAX_MS,
        RUNTIME_APP_JOBS_WORKER_DEFAULTS.backoffMaxMs,
        86_400_000
    )
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: boundedPositiveInt(
            env.RUNTIME_APP_JOBS_WORKER_INTERVAL_MS,
            RUNTIME_APP_JOBS_WORKER_DEFAULTS.intervalMs,
            3_600_000
        ),
        concurrency: boundedPositiveInt(
            env.RUNTIME_APP_JOBS_WORKER_CONCURRENCY,
            RUNTIME_APP_JOBS_WORKER_DEFAULTS.concurrency,
            RUNTIME_APP_JOBS_WORKER_DEFAULTS.concurrencyMax
        ),
        batchSize: boundedPositiveInt(
            env.RUNTIME_APP_JOBS_WORKER_BATCH_SIZE,
            RUNTIME_APP_JOBS_WORKER_DEFAULTS.batchSize,
            RUNTIME_APP_JOBS_WORKER_DEFAULTS.batchSizeMax
        ),
        leaseMs,
        heartbeatMs: Math.min(leaseMs, heartbeatConfigured),
        backoffBaseMs,
        backoffMaxMs: Math.max(backoffBaseMs, backoffMaxMs),
    }
}

export type RuntimeAppJobsWorkerOutcome = {
    readonly jobId: string
    readonly name: string
    readonly outcome: 'completed' | 'retried' | 'dead_lettered' | 'abandoned'
    readonly code: string | null
}

export type RuntimeAppJobsTickResult = {
    readonly recovered: number
    readonly expired: number
    readonly claimed: number
    readonly completed: number
    readonly failed: number
    readonly retried: number
    readonly deadLettered: number
    readonly abandoned: number
    readonly outcomes: readonly RuntimeAppJobsWorkerOutcome[]
}

export type RuntimeAppJobsWorkerOptions = {
    readonly now?: () => Date
    readonly workerId?: string
    readonly config?: Partial<RuntimeAppJobsWorkerConfig>
    readonly env?: Readonly<Record<string, string | undefined>>
}

export type RuntimeAppJobsWorkerRequirements =
    | RuntimeAppJobsService
    | RuntimeAppG04Repository
    | ProcessEnginePort
    | RuntimeAppG04Config

export type RuntimeAppJobsWorkerShape = {
    readonly config: RuntimeAppJobsWorkerConfig
    readonly tick: (input?: {
        readonly now?: Date
    }) => Effect.Effect<
        RuntimeAppJobsTickResult,
        never,
        RuntimeAppJobsWorkerRequirements
    >
    readonly run: () => Effect.Effect<
        void,
        never,
        RuntimeAppJobsWorkerRequirements
    >
}

type WorkerDeps = {
    readonly service: RuntimeAppJobsServiceShape
    readonly repository: RuntimeAppG04RepositoryShape
    readonly engine: ProcessEnginePortShape
    readonly g04Config: RuntimeAppG04ConfigShape
    readonly nodeTransport: JobNodeAdminTransportPortShape
    readonly clock: () => Date
    readonly workerId: string
    readonly config: RuntimeAppJobsWorkerConfig
}

function describeCause(cause: unknown): string {
    if (cause instanceof Error) return sanitizeJobError(cause.message, 200)
    if (typeof cause === 'object' && cause !== null) {
        const reason = Reflect.get(cause, 'reason')
        if (typeof reason === 'string' && reason.length > 0) {
            return sanitizeJobError(reason, 200)
        }
        const message = Reflect.get(cause, 'message')
        if (typeof message === 'string' && message.length > 0) {
            return sanitizeJobError(message, 200)
        }
    }
    return sanitizeJobError(
        typeof cause === 'string' ? cause : 'unknown error',
        200
    )
}

function conflictReasonOf(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null
    const reason = Reflect.get(error, 'reason')
    return typeof reason === 'string' ? reason : null
}

function isLeaseLostError(error: unknown): boolean {
    const reason = conflictReasonOf(error)
    return reason === 'lease_lost' || reason === 'stale_worker_result'
}

function executorFailureFromCause(
    cause: Cause.Cause<unknown>
): ExecutorFailure {
    const failure = Cause.findErrorOption(cause)
    if (failure._tag === 'Some' && failure.value instanceof ExecutorFailure) {
        return failure.value
    }
    return new ExecutorFailure({
        code: 'executor_failure',
        dependency: 'job-executor',
        manualPath: JOB_EXECUTOR_MANUAL_PATH,
        retryable: true,
        detailMessage: describeCause(Cause.squash(cause)),
    })
}

/**
 * Runtime-app durable jobs worker: recovers expired leases, expires due TTL
 * jobs, claims bounded batches, runs executors under a heartbeat race and
 * writes terminal/retry states only while holding the lease.
 */
export class RuntimeAppJobsWorker extends Context.Service<
    RuntimeAppJobsWorker,
    RuntimeAppJobsWorkerShape
>()('runtime/RuntimeAppJobsWorker') {
    static readonly live = class RuntimeAppJobsWorkerImpl implements RuntimeAppJobsWorkerShape {
        readonly config: RuntimeAppJobsWorkerConfig
        private readonly now: () => Date
        private readonly workerId: string

        constructor(options: RuntimeAppJobsWorkerOptions = {}) {
            const base = resolveRuntimeAppJobsWorkerConfig(options.env)
            const merged: RuntimeAppJobsWorkerConfig = {
                ...base,
                ...options.config,
            }
            const leaseMs = Math.max(
                1,
                Math.trunc(merged.leaseMs || base.leaseMs)
            )
            const heartbeatMs =
                options.config?.heartbeatMs !== undefined
                    ? Math.max(1, Math.trunc(options.config.heartbeatMs))
                    : options.config?.leaseMs !== undefined
                      ? Math.min(
                            leaseMs,
                            Math.max(100, Math.floor(leaseMs / 3))
                        )
                      : Math.max(
                            1,
                            Math.min(leaseMs, Math.trunc(merged.heartbeatMs))
                        )
            const backoffBaseMs = Math.max(1, Math.trunc(merged.backoffBaseMs))
            this.config = {
                enabled: merged.enabled,
                intervalMs: Math.max(1, Math.trunc(merged.intervalMs)),
                concurrency: Math.max(
                    1,
                    Math.min(
                        RUNTIME_APP_JOBS_WORKER_DEFAULTS.concurrencyMax,
                        Math.trunc(merged.concurrency)
                    )
                ),
                batchSize: Math.max(
                    1,
                    Math.min(
                        RUNTIME_APP_JOBS_WORKER_DEFAULTS.batchSizeMax,
                        Math.trunc(merged.batchSize)
                    )
                ),
                leaseMs,
                heartbeatMs,
                backoffBaseMs,
                backoffMaxMs: Math.max(
                    backoffBaseMs,
                    Math.trunc(merged.backoffMaxMs)
                ),
            }
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ?? `runtime-app-worker-${randomUUID()}`
        }

        private auditRow(
            repository: Pick<RuntimeAppG04RepositoryShape, 'recordAudit'>,
            row: RuntimeJobRecord,
            action: string,
            outcome: 'allowed' | 'failed' | 'denied',
            reason: string | null,
            metadata: Record<string, unknown> | null
        ): Effect.Effect<void> {
            const claims = syntheticJobClaims(row)
            return Effect.promise(() =>
                recordG04Audit(repository, {
                    claims,
                    action,
                    resourceType: 'runtime_job',
                    resourceId: row.id,
                    outcome,
                    reason,
                    metadata,
                })
            )
        }

        private loadRow(
            repository: RuntimeAppG04RepositoryShape,
            jobId: string
        ): Effect.Effect<RuntimeJobRecord | null> {
            return Effect.result(
                Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.getJobById(jobId)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) => cause,
                })
            ).pipe(
                Effect.flatMap((outcome) => {
                    if (Result.isFailure(outcome)) {
                        return Effect.logWarning(
                            `runtime-app jobs worker could not re-read job ${jobId}: ${describeCause(outcome.failure)}`
                        ).pipe(Effect.as(null))
                    }
                    return Effect.succeed(outcome.success)
                })
            )
        }

        private updateScheduleRunForRow(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeJobRecord,
            input: {
                readonly status: 'succeeded' | 'failed'
                readonly finishedAt: Date
                readonly error: string | null
            }
        ): Effect.Effect<void> {
            const schedule = scheduleJobPayloadFor(row.payload)
            if (schedule === null) return Effect.void
            const startedAt = row.updatedAt
            const patch = {
                status: input.status,
                startedAt,
                finishedAt: input.finishedAt,
                error: input.error,
                updatedAt: input.finishedAt,
            }
            const claims = syntheticJobClaims(row)
            return Effect.promise(async () => {
                try {
                    if (
                        typeof repository.updateScheduleRunForJob === 'function'
                    ) {
                        await repository.updateScheduleRunForJob(
                            claims,
                            {
                                scheduleId: schedule.scheduleId,
                                runId: schedule.runId,
                                jobId: row.id,
                            },
                            patch
                        )
                        return
                    }
                    const existing = await repository.getScheduleRun(
                        claims,
                        schedule.scheduleId,
                        schedule.runId
                    )
                    if (existing === null || existing.jobId !== row.id) return
                    await repository.updateScheduleRun(schedule.runId, patch)
                } catch {
                    // Best effort: run reconciliation also observes the job state.
                }
            })
        }

        private heartbeatLoop(
            rowId: string,
            deps: WorkerDeps
        ): Effect.Effect<never, LeaseLost, RuntimeAppJobsWorkerRequirements> {
            const maxMissed = 2
            const intervalMs = Math.max(1, this.config.heartbeatMs)
            let missed = 0
            return Effect.gen({ self: this }, function* () {
                for (;;) {
                    yield* Effect.sleep(Duration.millis(intervalMs))
                    const outcome = yield* Effect.result(
                        deps.service.heartbeat(rowId, deps.workerId, {
                            now: deps.clock(),
                            leaseMs: deps.config.leaseMs,
                        })
                    )
                    if (Result.isFailure(outcome)) {
                        if (isLeaseLostError(outcome.failure)) {
                            return yield* Effect.fail(
                                new LeaseLost({ jobId: rowId })
                            )
                        }
                        missed += 1
                        yield* Effect.logWarning(
                            `runtime-app jobs worker heartbeat failed for job ${rowId} (missed ${String(missed)}, max ${String(maxMissed)}): ${describeCause(outcome.failure)}`
                        )
                        if (missed > maxMissed) {
                            return yield* Effect.fail(
                                new LeaseLost({ jobId: rowId })
                            )
                        }
                    } else {
                        missed = 0
                    }
                }
            })
        }

        private executeJob(
            row: RuntimeJobRecord,
            deps: WorkerDeps
        ): Effect.Effect<
            RuntimeAppJobsWorkerOutcome,
            never,
            RuntimeAppJobsWorkerRequirements
        > {
            const work = Effect.gen({ self: this }, function* () {
                const execution = yield* executeRuntimeAppJob({
                    row,
                    repository: deps.repository,
                    engine: deps.engine,
                    config: deps.g04Config,
                    nodeTransport: deps.nodeTransport,
                    now: deps.clock,
                }).pipe(
                    Effect.map((result) => ({
                        ok: true as const,
                        result,
                    })),
                    Effect.catchCause((cause) =>
                        Effect.succeed({
                            ok: false as const,
                            failure: executorFailureFromCause(cause),
                        })
                    )
                )
                if (execution.ok) {
                    const completedAt = deps.clock()
                    const completion = yield* Effect.result(
                        deps.service.complete(
                            row.id,
                            deps.workerId,
                            execution.result,
                            { now: completedAt }
                        )
                    )
                    if (Result.isFailure(completion)) {
                        yield* Effect.logWarning(
                            `runtime-app jobs worker could not complete job ${row.id}: ${describeCause(completion.failure)}`
                        )
                        return {
                            jobId: row.id,
                            name: row.name,
                            outcome: 'abandoned' as const,
                            code: isLeaseLostError(completion.failure)
                                ? 'stale_worker_result'
                                : 'complete_failed',
                        }
                    }
                    const updated = completion.success
                    yield* this.auditRow(
                        deps.repository,
                        row,
                        'jobs.worker.complete',
                        'allowed',
                        null,
                        {
                            jobId: row.id,
                            attempts: updated.attempts,
                        }
                    )
                    yield* this.updateScheduleRunForRow(deps.repository, row, {
                        status: 'succeeded',
                        finishedAt: completedAt,
                        error: null,
                    })
                    return {
                        jobId: row.id,
                        name: row.name,
                        outcome: 'completed' as const,
                        code: null,
                    }
                }
                const failure = execution.failure
                const failedAt = deps.clock()
                const errorString = executorFailureErrorString(failure)
                const failureOutcome = yield* Effect.result(
                    deps.service.fail(row.id, deps.workerId, errorString, {
                        now: failedAt,
                        permanent: !failure.retryable,
                        backoffBaseMs: deps.config.backoffBaseMs,
                        backoffMaxMs: deps.config.backoffMaxMs,
                        result: executorFailureResult(failure),
                    })
                )
                if (Result.isFailure(failureOutcome)) {
                    yield* Effect.logWarning(
                        `runtime-app jobs worker could not record failure for job ${row.id}: ${describeCause(failureOutcome.failure)}`
                    )
                    return {
                        jobId: row.id,
                        name: row.name,
                        outcome: 'abandoned' as const,
                        code: isLeaseLostError(failureOutcome.failure)
                            ? 'stale_worker_result'
                            : 'fail_failed',
                    }
                }
                const updated = failureOutcome.success
                if (updated.status === 'queued') {
                    yield* this.auditRow(
                        deps.repository,
                        row,
                        'jobs.worker.fail',
                        'failed',
                        failure.code,
                        {
                            jobId: row.id,
                            attempts: updated.attempts,
                            code: failure.code,
                            dependency: failure.dependency,
                        }
                    )
                    return {
                        jobId: row.id,
                        name: row.name,
                        outcome: 'retried' as const,
                        code: failure.code,
                    }
                }
                if (updated.status === 'failed') {
                    yield* this.auditRow(
                        deps.repository,
                        row,
                        'jobs.worker.dead_letter',
                        'failed',
                        failure.code,
                        {
                            jobId: row.id,
                            attempts: updated.attempts,
                            code: failure.code,
                            dependency: failure.dependency,
                        }
                    )
                    yield* this.updateScheduleRunForRow(deps.repository, row, {
                        status: 'failed',
                        finishedAt: failedAt,
                        error: sanitizeJobError(
                            updated.error ?? errorString,
                            500
                        ),
                    })
                    return {
                        jobId: row.id,
                        name: row.name,
                        outcome: 'dead_lettered' as const,
                        code: failure.code,
                    }
                }
                return {
                    jobId: row.id,
                    name: row.name,
                    outcome: 'abandoned' as const,
                    code: 'unexpected_status',
                }
            })
            return Effect.raceFirst(
                work,
                this.heartbeatLoop(row.id, deps)
            ).pipe(
                Effect.catchCause((cause) =>
                    Effect.gen({ self: this }, function* () {
                        const causeError = Cause.findErrorOption(cause)
                        const leaseLost =
                            causeError._tag === 'Some' &&
                            causeError.value instanceof LeaseLost
                        const reason = leaseLost
                            ? 'lease_lost'
                            : describeCause(Cause.squash(cause))
                        yield* Effect.logWarning(
                            `runtime-app jobs worker abandoned job ${row.id}: ${reason}`
                        )
                        return {
                            jobId: row.id,
                            name: row.name,
                            outcome: 'abandoned' as const,
                            code: leaseLost ? 'lease_lost' : 'abandoned',
                        }
                    })
                )
            )
        }

        tick(input?: {
            readonly now?: Date
        }): Effect.Effect<
            RuntimeAppJobsTickResult,
            never,
            RuntimeAppJobsWorkerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const service = yield* RuntimeAppJobsService
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const g04Config = yield* RuntimeAppG04Config
                const nodeTransportOption = yield* Effect.serviceOption(
                    JobNodeAdminTransportPort
                )
                const nodeTransport = Option.getOrElse(
                    nodeTransportOption,
                    () => liveJobNodeAdminTransportPort()
                )
                const clock = () => input?.now ?? this.now()
                const tickNow = clock()
                const deps: WorkerDeps = {
                    service,
                    repository,
                    engine,
                    g04Config,
                    nodeTransport,
                    clock,
                    workerId: this.workerId,
                    config: this.config,
                }

                let recovered = 0
                const recoveredOutcome = yield* Effect.result(
                    service.recoverExpiredLeases(tickNow, {
                        limit: this.config.batchSize,
                        backoffBaseMs: this.config.backoffBaseMs,
                        backoffMaxMs: this.config.backoffMaxMs,
                    })
                )
                if (Result.isSuccess(recoveredOutcome)) {
                    recovered = recoveredOutcome.success.length
                    for (const job of recoveredOutcome.success) {
                        const row = yield* this.loadRow(repository, job.id)
                        if (row === null) continue
                        yield* this.auditRow(
                            repository,
                            row,
                            'jobs.worker.recover',
                            'allowed',
                            null,
                            {
                                jobId: row.id,
                                attempts: row.attempts,
                                status: row.status,
                                error: row.error ?? 'lease_expired',
                            }
                        )
                    }
                } else {
                    yield* Effect.logWarning(
                        `runtime-app jobs worker lease recovery failed: ${describeCause(recoveredOutcome.failure)}`
                    )
                }

                let expired = 0
                const expiredOutcome = yield* Effect.result(
                    service.expireJobs(tickNow, {
                        limit: this.config.batchSize,
                    })
                )
                if (Result.isSuccess(expiredOutcome)) {
                    expired = expiredOutcome.success.length
                    for (const job of expiredOutcome.success) {
                        const row = yield* this.loadRow(repository, job.id)
                        if (row === null) continue
                        yield* this.auditRow(
                            repository,
                            row,
                            'jobs.worker.expire',
                            'allowed',
                            'ttl_expired',
                            {
                                jobId: row.id,
                                attempts: row.attempts,
                                error: 'ttl_expired',
                            }
                        )
                    }
                } else {
                    yield* Effect.logWarning(
                        `runtime-app jobs worker expiration failed: ${describeCause(expiredOutcome.failure)}`
                    )
                }

                const claimLimit = Math.min(
                    this.config.batchSize,
                    this.config.concurrency
                )
                const claimedRows: RuntimeJobRecord[] = []
                for (let index = 0; index < claimLimit; index += 1) {
                    const claimOutcome = yield* Effect.result(
                        service.claim(this.workerId, {
                            now: clock(),
                            leaseMs: this.config.leaseMs,
                        })
                    )
                    if (Result.isFailure(claimOutcome)) {
                        yield* Effect.logWarning(
                            `runtime-app jobs worker claim failed: ${describeCause(claimOutcome.failure)}`
                        )
                        break
                    }
                    const claimed = claimOutcome.success
                    if (claimed === null) break
                    const row = yield* this.loadRow(repository, claimed.id)
                    if (row === null) continue
                    claimedRows.push(row)
                    yield* this.auditRow(
                        repository,
                        row,
                        'jobs.worker.claim',
                        'allowed',
                        null,
                        {
                            jobId: row.id,
                            attempts: row.attempts,
                        }
                    )
                }

                const outcomes = yield* Effect.forEach(
                    claimedRows,
                    (row) => this.executeJob(row, deps),
                    { concurrency: this.config.concurrency }
                )
                const completed = outcomes.filter(
                    (outcome) => outcome.outcome === 'completed'
                ).length
                const retried = outcomes.filter(
                    (outcome) => outcome.outcome === 'retried'
                ).length
                const deadLettered = outcomes.filter(
                    (outcome) => outcome.outcome === 'dead_lettered'
                ).length
                const abandoned = outcomes.filter(
                    (outcome) => outcome.outcome === 'abandoned'
                ).length
                return {
                    recovered,
                    expired,
                    claimed: claimedRows.length,
                    completed,
                    failed: retried + deadLettered,
                    retried,
                    deadLettered,
                    abandoned,
                    outcomes,
                }
            })
        }

        run(): Effect.Effect<void, never, RuntimeAppJobsWorkerRequirements> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime app jobs worker is disabled (RUNTIME_APP_JOBS_WORKER_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        this.tick().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app jobs worker tick failed: ${describeCause(Cause.squash(cause))}`
                                )
                            )
                        )
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}
