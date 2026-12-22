import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
    type RuntimeJobAttemptRecord,
    type RuntimeJobRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE_DIGEST,
    makeFakeEngine,
    makeMemoryG04Repository,
    testClaims,
    type FakeEngine,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import {
    JobNodeAdminTransportPort,
    type JobNodeAdminTransportPortShape,
} from './runtime-app.jobs.node-transport'
import {
    RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT,
    clampJobBatchLimit,
    computeJobBackoffMs,
} from './runtime-app.jobs.rules'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'
import {
    RuntimeAppJobsWorker,
    type RuntimeAppJobsWorkerConfig,
} from './runtime-app.jobs.worker'
import { RuntimeAppProcessPolicyRepository } from './runtime-app.process-policy.repository'

import type { RuntimeAppProcessPolicyRepositoryShape } from './runtime-app.process-policy.repository'

export const JOBS_TEST_NOW = new Date('2026-01-05T00:00:00.000Z')
export const JOBS_TEST_IMAGE_NAME = 'registry.example/app'
export const JOBS_TEST_IMAGE_DIGEST = G04_TEST_IMAGE_DIGEST
export const JOBS_TEST_SCHEDULE_ID = '66666666-6666-4666-8666-666666666666'
export const JOBS_TEST_RUN_ID = '77777777-7777-4777-8777-777777777777'

export type StrictJobsRepository = MemoryG04Repository & {
    attempts: RuntimeJobAttemptRecord[]
}

function inScope(
    row: {
        readonly organizationId: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly workloadId: string
    },
    claims: {
        readonly organizationId: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly sub: string
    }
): boolean {
    return (
        row.organizationId === claims.organizationId &&
        row.serviceId === claims.serviceId &&
        row.deploymentId === claims.deploymentId &&
        row.workloadId === claims.sub
    )
}

/**
 * Strict in-memory jobs repository wrapping the shared G04 memory repository.
 * Job lease/attempt/backoff transitions mirror the live SQL guards so service
 * and worker race tests exercise the real protocol semantics.
 */
export function makeStrictJobsRepository(): StrictJobsRepository {
    const base = makeMemoryG04Repository()
    const attempts: RuntimeJobAttemptRecord[] = []

    const markAttemptsForJob = (
        jobId: string,
        attemptNumber: number | null,
        patch: Partial<RuntimeJobAttemptRecord>
    ): void => {
        for (let index = 0; index < attempts.length; index += 1) {
            const row = attempts[index]
            if (row === undefined) continue
            if (
                row.jobId === jobId &&
                (attemptNumber === null ||
                    row.attemptNumber === attemptNumber) &&
                row.status === 'leased'
            ) {
                attempts[index] = { ...row, ...patch }
            }
        }
    }

    const strict: StrictJobsRepository = {
        ...base,
        attempts,
        async markOpenAttempts(jobId, patch) {
            await Promise.resolve();
            markAttemptsForJob(jobId, null, {
                status: patch.status,
                finishedAt: patch.finishedAt,
                error: patch.error,
            })
        },
        async claimNextJob(input) {
            await Promise.resolve();
            const candidates = base.state.jobs
                .filter(
                    (row) =>
                        row.status === 'queued' &&
                        row.runAt.getTime() <= input.now.getTime() &&
                        row.expiresAt.getTime() > input.now.getTime()
                )
                .sort(
                    (a, b) =>
                        a.runAt.getTime() - b.runAt.getTime() ||
                        a.createdAt.getTime() - b.createdAt.getTime()
                )
            const job = candidates[0]
            if (job === undefined) return null
            const nextAttempts = job.attempts + 1
            const leaseExpiresAt = new Date(input.now.getTime() + input.leaseMs)
            const next: RuntimeJobRecord = {
                ...job,
                status: 'leased',
                attempts: nextAttempts,
                leaseOwner: input.workerId,
                leaseExpiresAt,
                heartbeatAt: input.now,
                updatedAt: input.now,
            }
            base.state.jobs[base.state.jobs.indexOf(job)] = next
            attempts.push({
                id: randomUUID(),
                jobId: job.id,
                organizationId: job.organizationId,
                serviceId: job.serviceId,
                deploymentId: job.deploymentId,
                attemptNumber: nextAttempts,
                workerId: input.workerId,
                status: 'leased',
                leasedAt: input.now,
                heartbeatAt: input.now,
                leaseExpiresAt,
                finishedAt: null,
                result: null,
                error: null,
                createdAt: input.now,
            })
            base.notifyJobs()
            return next
        },
        async heartbeatJob(input) {
            await Promise.resolve();
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId &&
                    row.leaseExpiresAt !== null &&
                    row.leaseExpiresAt.getTime() > input.now.getTime()
            )
            if (index < 0) return null
            const job = base.state.jobs[index]
            if (job === undefined) return null
            const leaseExpiresAt = new Date(input.now.getTime() + input.leaseMs)
            const next: RuntimeJobRecord = {
                ...job,
                heartbeatAt: input.now,
                leaseExpiresAt,
                updatedAt: input.now,
            }
            base.state.jobs[index] = next
            markAttemptsForJob(job.id, job.attempts, {
                heartbeatAt: input.now,
                leaseExpiresAt,
            })
            base.notifyJobs()
            return next
        },
        async completeJob(input) {
            await Promise.resolve();
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId &&
                    row.leaseExpiresAt !== null &&
                    row.leaseExpiresAt.getTime() > input.now.getTime()
            )
            if (index < 0) return null
            const job = base.state.jobs[index]
            if (job === undefined) return null
            const next: RuntimeJobRecord = {
                ...job,
                status: 'completed',
                result: input.result,
                completedAt: input.now,
                leaseOwner: null,
                leaseExpiresAt: null,
                updatedAt: input.now,
            }
            base.state.jobs[index] = next
            markAttemptsForJob(job.id, job.attempts, {
                status: 'completed',
                finishedAt: input.now,
                result: input.result,
            })
            base.notifyJobs()
            return next
        },
        async failJob(input) {
            await Promise.resolve();
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId &&
                    row.leaseExpiresAt !== null &&
                    row.leaseExpiresAt.getTime() > input.now.getTime()
            )
            if (index < 0) return null
            const job = base.state.jobs[index]
            if (job === undefined) return null
            const retry =
                input.permanent !== true && job.attempts < job.maxAttempts
            const runAt = retry
                ? new Date(
                      input.now.getTime() +
                          computeJobBackoffMs(
                              job.attempts,
                              input.backoffBaseMs,
                              input.backoffMaxMs
                          )
                  )
                : job.runAt
            const next: RuntimeJobRecord = {
                ...job,
                status: retry ? 'queued' : 'failed',
                error: input.error,
                leaseOwner: null,
                leaseExpiresAt: null,
                heartbeatAt: null,
                runAt,
                result: retry ? job.result : (input.result ?? null),
                completedAt: retry ? null : input.now,
                updatedAt: input.now,
            }
            base.state.jobs[index] = next
            markAttemptsForJob(job.id, job.attempts, {
                status: 'failed',
                finishedAt: input.now,
                error: input.error,
                result: input.result ?? null,
            })
            base.notifyJobs()
            return next
        },
        async recoverExpiredLeases(now, options = {}) {
            await Promise.resolve();
            const limit = clampJobBatchLimit(
                options.limit,
                RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT
            )
            const due = base.state.jobs
                .filter(
                    (row) =>
                        row.status === 'leased' &&
                        row.leaseExpiresAt !== null &&
                        row.leaseExpiresAt.getTime() <= now.getTime()
                )
                .sort(
                    (a, b) =>
                        (a.leaseExpiresAt?.getTime() ?? 0) -
                        (b.leaseExpiresAt?.getTime() ?? 0)
                )
                .slice(0, limit)
            const recovered: RuntimeJobRecord[] = []
            for (const job of due) {
                const ttlExpired = job.expiresAt.getTime() <= now.getTime()
                const attemptError = ttlExpired
                    ? 'ttl_expired'
                    : 'lease_expired'
                markAttemptsForJob(job.id, null, {
                    status: 'expired',
                    finishedAt: now,
                    error: attemptError,
                })
                const retry = !ttlExpired && job.attempts < job.maxAttempts
                const runAt = retry
                    ? new Date(
                          now.getTime() +
                              computeJobBackoffMs(
                                  job.attempts,
                                  options.backoffBaseMs,
                                  options.backoffMaxMs
                              )
                      )
                    : job.runAt
                const next: RuntimeJobRecord = {
                    ...job,
                    status: retry ? 'queued' : 'failed',
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    heartbeatAt: null,
                    runAt,
                    error: ttlExpired ? 'ttl_expired' : 'lease_expired',
                    completedAt: retry ? null : now,
                    updatedAt: now,
                }
                base.state.jobs[base.state.jobs.indexOf(job)] = next
                recovered.push(next)
            }
            if (recovered.length > 0) base.notifyJobs()
            return recovered
        },
        async expireJobs(now, limitInput) {
            await Promise.resolve();
            const limit = clampJobBatchLimit(
                limitInput,
                RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT
            )
            const due = base.state.jobs
                .filter(
                    (row) =>
                        (row.status === 'queued' || row.status === 'leased') &&
                        row.expiresAt.getTime() <= now.getTime()
                )
                .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())
                .slice(0, limit)
            const expired: RuntimeJobRecord[] = []
            for (const job of due) {
                markAttemptsForJob(job.id, null, {
                    status: 'expired',
                    finishedAt: now,
                    error: 'ttl_expired',
                })
                const next: RuntimeJobRecord = {
                    ...job,
                    status: 'failed',
                    error: 'ttl_expired',
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    heartbeatAt: null,
                    completedAt: now,
                    updatedAt: now,
                }
                base.state.jobs[base.state.jobs.indexOf(job)] = next
                expired.push(next)
            }
            if (expired.length > 0) base.notifyJobs()
            return expired
        },
        async updateJobIfStatus(input) {
            await Promise.resolve();
            if (input.allowedStatuses.length === 0) return null
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    (input.claims === null || inScope(row, input.claims)) &&
                    input.allowedStatuses.includes(row.status) &&
                    (input.expiresAtLte === undefined ||
                        row.expiresAt.getTime() <= input.expiresAtLte.getTime())
            )
            if (index < 0) return null
            const current = base.state.jobs[index]
            if (current === undefined) return null
            const next: RuntimeJobRecord = {
                ...current,
                ...input.patch,
                updatedAt: input.patch.updatedAt ?? new Date(),
            }
            base.state.jobs[index] = next
            base.notifyJobs()
            return next
        },
        async cancelJobIfActive(input) {
            await Promise.resolve();
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    inScope(row, input.claims) &&
                    (row.status === 'queued' || row.status === 'leased')
            )
            if (index < 0) return null
            const row = base.state.jobs[index]
            if (row === undefined) return null
            const next: RuntimeJobRecord = {
                ...row,
                status: 'cancelled',
                cancelledAt: input.now,
                leaseOwner: null,
                leaseExpiresAt: null,
                updatedAt: input.now,
            }
            base.state.jobs[index] = next
            markAttemptsForJob(row.id, null, {
                status: 'stale',
                finishedAt: input.now,
                error: 'cancelled',
            })
            base.notifyJobs()
            return next
        },
        async expireJobIfDue(input) {
            await Promise.resolve();
            const index = base.state.jobs.findIndex(
                (row) =>
                    row.id === input.jobId &&
                    (row.status === 'queued' || row.status === 'leased') &&
                    row.expiresAt.getTime() <= input.now.getTime()
            )
            if (index < 0) return null
            const row = base.state.jobs[index]
            if (row === undefined) return null
            const next: RuntimeJobRecord = {
                ...row,
                status: 'failed',
                error: 'ttl_expired',
                leaseOwner: null,
                leaseExpiresAt: null,
                heartbeatAt: null,
                completedAt: input.now,
                updatedAt: input.now,
            }
            base.state.jobs[index] = next
            markAttemptsForJob(row.id, null, {
                status: 'expired',
                finishedAt: input.now,
                error: 'ttl_expired',
            })
            base.notifyJobs()
            return next
        },
    }
    return strict
}

export function makeJobRow(
    overrides: Partial<RuntimeJobRecord> = {}
): RuntimeJobRecord {
    const claims = testClaims()
    return {
        id: randomUUID(),
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        nodeId: null,
        name: 'test-job',
        payload: { x: 1 },
        idempotencyKey: null,
        status: 'queued',
        attempts: 0,
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 3600,
        runAt: JOBS_TEST_NOW,
        expiresAt: new Date(JOBS_TEST_NOW.getTime() + 3_600_000),
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        result: null,
        error: null,
        cancelledAt: null,
        completedAt: null,
        createdAt: JOBS_TEST_NOW,
        updatedAt: JOBS_TEST_NOW,
        ...overrides,
    }
}

export function makeScheduleJobPayload(
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        scheduleId: JOBS_TEST_SCHEDULE_ID,
        runId: JOBS_TEST_RUN_ID,
        trigger: 'manual',
        command: ['echo', 'hello'],
        image: JOBS_TEST_IMAGE_NAME,
        imageDigest: JOBS_TEST_IMAGE_DIGEST,
        scheduledFor: null,
        ...overrides,
    }
}

export function makeScheduleRunRow(
    job: RuntimeJobRecord,
    overrides: Partial<RuntimeScheduleRunRecord> = {}
): RuntimeScheduleRunRecord {
    return {
        id: JOBS_TEST_RUN_ID,
        scheduleId: JOBS_TEST_SCHEDULE_ID,
        organizationId: job.organizationId,
        serviceId: job.serviceId,
        deploymentId: job.deploymentId,
        environment: job.environment,
        trigger: 'manual',
        actorType: 'workload',
        actorId: job.workloadId,
        status: 'enqueued',
        jobId: job.id,
        scheduledFor: null,
        startedAt: null,
        finishedAt: null,
        error: null,
        createdAt: job.createdAt,
        updatedAt: job.createdAt,
        ...overrides,
    }
}

export type WorkerHarnessOptions = {
    readonly workerId?: string
    readonly workerConfig?: Partial<RuntimeAppJobsWorkerConfig>
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly nodeTransport?: JobNodeAdminTransportPortShape
    readonly repo?: StrictJobsRepository
    readonly engine?: FakeEngine
    readonly now?: Date
    readonly g04Config?: Partial<RuntimeAppG04ConfigShape>
    readonly policyRepository?: RuntimeAppProcessPolicyRepositoryShape
}

export function makeWorkerHarness(options: WorkerHarnessOptions = {}) {
    const repo = options.repo ?? makeStrictJobsRepository()
    const engine = options.engine ?? makeFakeEngine()
    let now = options.now ?? JOBS_TEST_NOW
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        now: () => now,
        ...options.g04Config,
    }
    const jobs = new RuntimeAppJobsService.live({ now: () => now })
    const createWorker = (
        workerId: string,
        configOverrides: Partial<RuntimeAppJobsWorkerConfig> = {}
    ) =>
        new RuntimeAppJobsWorker.live({
            now: () => now,
            workerId,
            env: options.env,
            config: {
                intervalMs: 10,
                concurrency: 2,
                batchSize: 5,
                leaseMs: 30_000,
                heartbeatMs: 10_000,
                backoffBaseMs: 1_000,
                backoffMaxMs: 4_000,
                ...options.workerConfig,
                ...configOverrides,
            },
        })
    const worker = createWorker(options.workerId ?? 'worker-1')
    let context = Context.empty().pipe(
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config),
        Context.add(RuntimeAppJobsService, jobs)
    )
    if (options.nodeTransport !== undefined) {
        context = context.pipe(
            Context.add(JobNodeAdminTransportPort, options.nodeTransport)
        )
    }
    if (options.policyRepository !== undefined) {
        context = context.pipe(
            Context.add(
                RuntimeAppProcessPolicyRepository,
                options.policyRepository
            )
        )
    }
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provide(context as never)
            )
        )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) => provide(effect)
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await provide(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return {
        repo,
        engine,
        config,
        jobs,
        worker,
        createWorker,
        nodeTransport: options.nodeTransport,
        policyRepository: options.policyRepository,
        setNow: (date: Date) => {
            now = date
        },
        run,
        runExit,
    }
}

export function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}
