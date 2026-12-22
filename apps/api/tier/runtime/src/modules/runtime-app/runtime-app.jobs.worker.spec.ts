import { Duration, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    ProcessEnginePortShape,
    ProcessTaskRunResult,
} from './runtime-app.g04.engine'
import { canonicalCommandDigest } from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE_DIGEST,
    makeFakeEngine,
    testClaims,
} from './runtime-app.g04.test-helpers'
import { liveJobNodeAdminTransportPort } from './runtime-app.jobs.node-transport'
import { makeMemoryProcessPolicyRepository } from './runtime-app.process-policy.repository'
import {
    JOB_EXECUTOR_MANUAL_PATH,
    PROCESS_ENGINE_MANUAL_PATH,
    RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
} from './runtime-app.jobs.rules'
import {
    JOBS_TEST_IMAGE_DIGEST,
    JOBS_TEST_IMAGE_NAME,
    JOBS_TEST_NOW,
    deferred,
    makeJobRow,
    makeScheduleJobPayload,
    makeScheduleRunRow,
    makeStrictJobsRepository,
    makeWorkerHarness,
} from './runtime-app.jobs.test-helpers'
import { resolveRuntimeAppJobsWorkerConfig } from './runtime-app.jobs.worker'

const claims = testClaims()

function enqueueInput(
    name: string,
    payload: Record<string, unknown>,
    overrides: Record<string, unknown> = {}
) {
    return {
        name,
        payload,
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 3600,
        ...overrides,
    }
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function overrideRunTask(
    engine: ReturnType<typeof makeFakeEngine>,
    runTask: ProcessEnginePortShape['runTask']
): void {
    Object.defineProperty(engine, 'runTask', {
        value: runTask,
        configurable: true,
    })
}

describe('runtime-app jobs worker lifecycle', () => {
    it('parses env config with safe bounds and defaults', () => {
        expect(resolveRuntimeAppJobsWorkerConfig({})).toEqual({
            enabled: true,
            intervalMs: 5000,
            concurrency: 4,
            batchSize: 20,
            leaseMs: 30_000,
            heartbeatMs: 10_000,
            backoffBaseMs: 5000,
            backoffMaxMs: 300_000,
        })
        const tuned = resolveRuntimeAppJobsWorkerConfig({
            RUNTIME_APP_JOBS_WORKER_ENABLED: ' FALSE ',
            RUNTIME_APP_JOBS_WORKER_INTERVAL_MS: '1500',
            RUNTIME_APP_JOBS_WORKER_CONCURRENCY: '999',
            RUNTIME_APP_JOBS_WORKER_BATCH_SIZE: '500',
            RUNTIME_APP_JOBS_WORKER_LEASE_MS: '9000',
            RUNTIME_APP_JOBS_WORKER_HEARTBEAT_MS: '50',
            RUNTIME_APP_JOBS_BACKOFF_BASE_MS: '250',
            RUNTIME_APP_JOBS_BACKOFF_MAX_MS: '100',
        })
        expect(tuned).toEqual({
            enabled: false,
            intervalMs: 1500,
            concurrency: 32,
            batchSize: 100,
            leaseMs: 9000,
            heartbeatMs: 100,
            backoffBaseMs: 250,
            backoffMaxMs: 250,
        })
        expect(
            resolveRuntimeAppJobsWorkerConfig({
                RUNTIME_APP_JOBS_WORKER_INTERVAL_MS: 'nope',
                RUNTIME_APP_JOBS_WORKER_CONCURRENCY: '-4',
                RUNTIME_APP_JOBS_WORKER_BATCH_SIZE: '1.5',
            })
        ).toMatchObject({
            enabled: true,
            intervalMs: 5000,
            concurrency: 4,
            batchSize: 20,
        })
    })

    it('returns immediately when disabled and survives tick defects in run()', async () => {
        const disabled = makeWorkerHarness({
            env: { RUNTIME_APP_JOBS_WORKER_ENABLED: 'false' },
        })
        await expect(
            disabled.run(disabled.worker.run())
        ).resolves.toBeUndefined()

        const h = makeWorkerHarness()
        const worker = h.createWorker('w-defect', { intervalMs: 1 })
        ;(
            worker as unknown as {
                tick: () => Effect.Effect<never>
            }
        ).tick = () =>
            Effect.sync(() => {
                throw new Error('tick defect')
            })
        const outcome = await h.runExit(
            Effect.race(
                worker.run(),
                Effect.sleep(Duration.millis(30)).pipe(Effect.as('slept'))
            )
        )
        expect(outcome).toEqual({ ok: true, value: 'slept' })
    })

    it('does not crash tick when claim storage fails', async () => {
        const repo = makeStrictJobsRepository()
        Object.defineProperty(repo, 'claimNextJob', {
            value: async () => {
                throw new Error('db down')
            },
        })
        const h = makeWorkerHarness({ repo })
        const result = await h.run(h.worker.tick())
        expect(result).toMatchObject({
            recovered: 0,
            expired: 0,
            claimed: 0,
            completed: 0,
            failed: 0,
            retried: 0,
            deadLettered: 0,
            abandoned: 0,
            outcomes: [],
        })
    })
})

describe('runtime-app jobs worker claiming', () => {
    it('bounds claims by batchSize/concurrency and lets two workers claim distinct jobs', async () => {
        const h = makeWorkerHarness({
            workerConfig: { concurrency: 2, batchSize: 3 },
        })
        for (let index = 0; index < 5; index += 1) {
            await h.run(
                h.jobs.enqueue(
                    claims,
                    enqueueInput(`task-${String(index)}`, {
                        kind: 'task',
                        command: ['echo', 'ok'],
                    })
                )
            )
        }
        const result = await h.run(h.worker.tick())
        expect(result.claimed).toBe(2)
        expect(result.completed).toBe(2)
        expect(result.outcomes).toHaveLength(2)
        expect(
            h.repo.state.jobs.filter((job) => job.status === 'queued')
        ).toHaveLength(3)

        const repo = makeStrictJobsRepository()
        const engine = makeFakeEngine()
        const first = makeWorkerHarness({
            repo,
            engine,
            workerId: 'w1',
            workerConfig: { concurrency: 1, batchSize: 1 },
        })
        const second = makeWorkerHarness({
            repo,
            engine,
            workerId: 'w2',
            workerConfig: { concurrency: 1, batchSize: 1 },
        })
        for (const name of ['one', 'two']) {
            await first.run(
                first.jobs.enqueue(
                    claims,
                    enqueueInput(name, {
                        kind: 'task',
                        command: ['echo', name],
                    })
                )
            )
        }
        const [a, b] = await Promise.all([
            first.run(first.worker.tick()),
            second.run(second.worker.tick()),
        ])
        expect(a.claimed + b.claimed).toBe(2)
        const ids = [...a.outcomes, ...b.outcomes].map(
            (outcome) => outcome.jobId
        )
        expect(new Set(ids).size).toBe(2)
        expect(a.completed + b.completed).toBe(2)

        const singleRepo = makeStrictJobsRepository()
        const sharedEngine = makeFakeEngine()
        const w1 = makeWorkerHarness({
            repo: singleRepo,
            engine: sharedEngine,
            workerId: 'wa',
            workerConfig: { concurrency: 1, batchSize: 1 },
        })
        const w2 = makeWorkerHarness({
            repo: singleRepo,
            engine: sharedEngine,
            workerId: 'wb',
            workerConfig: { concurrency: 1, batchSize: 1 },
        })
        await w1.run(
            w1.jobs.enqueue(
                claims,
                enqueueInput('only', { kind: 'task', command: ['echo', 'x'] })
            )
        )
        const [firstTick, secondTick] = await Promise.all([
            w1.run(w1.worker.tick()),
            w2.run(w2.worker.tick()),
        ])
        expect(firstTick.claimed + secondTick.claimed).toBe(1)
    })
})

describe('runtime-app jobs worker executors and persistence', () => {
    it('runs schedule jobs with row-only tenant claims and persists task/result/schedule run', async () => {
        const h = makeWorkerHarness()
        const job = makeJobRow({
            name: 'nightly',
            payload: makeScheduleJobPayload({
                organizationId: 'foreign-org',
                serviceId: 'foreign-service',
                workloadId: 'foreign-workload',
                nodeId: 'foreign-node',
            }),
        })
        await h.repo.insertJob(job)
        h.repo.state.scheduleRuns.push(makeScheduleRunRow(job))
        const captured: Array<{
            spec: {
                Image: string
                Cmd: string[]
                Labels: Record<string, string>
                Env: string[]
            }
            timeoutMs: number
            maxOutputBytes: number
        }> = []
        overrideRunTask(h.engine, async (input) => {
            captured.push({
                spec: input.spec,
                timeoutMs: input.timeoutMs,
                maxOutputBytes: input.maxOutputBytes,
            })
            return {
                containerId: 'task-container-1',
                exitCode: 0,
                output: `token=supersecret ${'x'.repeat(70_000)}`,
                truncated: false,
                timedOut: false,
                durationMs: 5,
            }
        })
        const result = await h.run(h.worker.tick())
        expect(result).toMatchObject({
            claimed: 1,
            completed: 1,
            failed: 0,
            retried: 0,
            deadLettered: 0,
            abandoned: 0,
        })
        expect(captured).toHaveLength(1)
        expect(captured[0]?.spec.Image).toBe(
            `${JOBS_TEST_IMAGE_NAME}@${JOBS_TEST_IMAGE_DIGEST}`
        )
        expect(captured[0]?.spec.Cmd).toEqual(['echo', 'hello'])
        expect(captured[0]?.spec.Labels).toMatchObject({
            'deployer.organization_id': job.organizationId,
            'deployer.service_id': job.serviceId,
            'deployer.workload_id': job.workloadId,
        })
        expect(captured[0]?.timeoutMs).toBe(job.timeoutMs)
        expect(captured[0]?.maxOutputBytes).toBe(
            RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES
        )

        expect(h.repo.state.tasks).toHaveLength(1)
        const task = h.repo.state.tasks[0]!
        expect(task).toMatchObject({
            organizationId: job.organizationId,
            serviceId: job.serviceId,
            workloadId: job.workloadId,
            nodeId: null,
            image: JOBS_TEST_IMAGE_NAME,
            imageDigest: JOBS_TEST_IMAGE_DIGEST,
            command: ['echo', 'hello'],
            commandDigest: canonicalCommandDigest(['echo', 'hello']),
            status: 'succeeded',
            exitCode: 0,
            outputTruncated: true,
            timedOut: false,
            timeoutMs: job.timeoutMs,
            ttlSeconds: job.ttlSeconds,
            maxOutputBytes: RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
            containerId: 'task-container-1',
            error: null,
        })
        expect(task.startedAt).toBeInstanceOf(Date)
        expect(task.finishedAt).toBeInstanceOf(Date)
        expect(task.expiresAt?.getTime()).toBe(job.expiresAt.getTime())
        expect(task.output).not.toContain('supersecret')
        expect(task.output).toContain('[REDACTED]')
        expect(Buffer.byteLength(task.output, 'utf8')).toBeLessThanOrEqual(
            RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES
        )

        const saved = h.repo.state.jobs.find((row) => row.id === job.id)!
        expect(saved.status).toBe('completed')
        expect(saved.result).toEqual({
            taskId: task.taskId,
            exitCode: 0,
            outputTruncated: true,
            timedOut: false,
        })
        const run = h.repo.state.scheduleRuns.find(
            (row) => row.id === makeScheduleRunRow(job).id
        )!
        expect(run.status).toBe('succeeded')
        expect(run.startedAt).toBeInstanceOf(Date)
        expect(run.finishedAt).toBeInstanceOf(Date)
        expect(run.error).toBeNull()
        expect(h.repo.state.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'jobs.worker.claim',
                'jobs.worker.complete',
            ])
        )
        const completeAudit = h.repo.state.audits.find(
            (audit) => audit.action === 'jobs.worker.complete'
        )!
        expect(completeAudit.claims.organizationId).toBe(job.organizationId)
        expect(JSON.stringify(h.repo.state.audits)).not.toContain('supersecret')
        expect(JSON.stringify(h.repo.state.audits)).not.toContain('foreign-org')
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.job.completed'
        )
    })

    it('never updates schedule runs outside the job tenant or bound to another job', async () => {
        const foreign = makeWorkerHarness()
        const victimJob = makeJobRow({
            organizationId: 'foreign-org',
            serviceId: 'foreign-service',
            deploymentId: 'foreign-deployment',
        })
        const victimRun = makeScheduleRunRow(victimJob, {
            id: '77777777-7777-4777-8777-777777777777',
            jobId: 'victim-job',
            status: 'enqueued',
        })
        const job = makeJobRow({
            name: 'cross-tenant-spoof',
            payload: makeScheduleJobPayload({
                scheduleId: victimRun.scheduleId,
                runId: victimRun.id,
            }),
        })
        await foreign.repo.insertJob(job)
        foreign.repo.state.scheduleRuns.push(victimRun)
        const foreignResult = await foreign.run(foreign.worker.tick())
        expect(foreignResult.completed).toBe(1)
        expect(
            foreign.repo.state.scheduleRuns.find(
                (row) => row.id === victimRun.id
            )
        ).toMatchObject({
            status: 'enqueued',
            finishedAt: null,
            error: null,
        })

        const otherJob = makeWorkerHarness()
        const ownedJob = makeJobRow({
            name: 'other-job-spoof',
            payload: makeScheduleJobPayload(),
        })
        const otherRun = makeScheduleRunRow(ownedJob, {
            id: '77777777-7777-4777-8777-777777777777',
            jobId: 'another-job-id',
            status: 'enqueued',
        })
        await otherJob.repo.insertJob(ownedJob)
        otherJob.repo.state.scheduleRuns.push(otherRun)
        const otherResult = await otherJob.run(otherJob.worker.tick())
        expect(otherResult.completed).toBe(1)
        expect(
            otherJob.repo.state.scheduleRuns.find(
                (row) => row.id === otherRun.id
            )
        ).toMatchObject({
            status: 'enqueued',
            finishedAt: null,
            error: null,
        })

        const scopedRepo = makeStrictJobsRepository()
        const scopedCalls: Array<{
            readonly organizationId: string
            readonly scheduleId: string
            readonly runId: string
            readonly jobId: string
        }> = []
        Object.defineProperty(scopedRepo, 'updateScheduleRunForJob', {
            value: async (
                scopedClaims: {
                    readonly organizationId: string
                    readonly serviceId: string
                    readonly deploymentId: string
                },
                input: {
                    readonly scheduleId: string
                    readonly runId: string
                    readonly jobId: string
                },
                patch: Partial<ReturnType<typeof makeScheduleRunRow>>
            ) => {
                scopedCalls.push({
                    organizationId: scopedClaims.organizationId,
                    scheduleId: input.scheduleId,
                    runId: input.runId,
                    jobId: input.jobId,
                })
                const index = scopedRepo.state.scheduleRuns.findIndex(
                    (row) =>
                        row.id === input.runId &&
                        row.scheduleId === input.scheduleId &&
                        row.jobId === input.jobId &&
                        row.organizationId === scopedClaims.organizationId &&
                        row.serviceId === scopedClaims.serviceId &&
                        row.deploymentId === scopedClaims.deploymentId
                )
                if (index < 0) return null
                const next = {
                    ...scopedRepo.state.scheduleRuns[index]!,
                    ...patch,
                }
                scopedRepo.state.scheduleRuns[index] = next
                return next
            },
        })
        const scoped = makeWorkerHarness({ repo: scopedRepo })
        const scopedJob = makeJobRow({
            name: 'scoped-own',
            payload: makeScheduleJobPayload(),
        })
        const scopedRun = makeScheduleRunRow(scopedJob)
        await scoped.repo.insertJob(scopedJob)
        scoped.repo.state.scheduleRuns.push(scopedRun)
        const scopedResult = await scoped.run(scoped.worker.tick())
        expect(scopedResult.completed).toBe(1)
        expect(scopedCalls).toEqual([
            {
                organizationId: scopedJob.organizationId,
                scheduleId: scopedRun.scheduleId,
                runId: scopedRun.id,
                jobId: scopedJob.id,
            },
        ])
        expect(
            scoped.repo.state.scheduleRuns.find(
                (row) => row.id === scopedRun.id
            )
        ).toMatchObject({ status: 'succeeded' })
    })

    it('applies workload process policy hardening and limits and enforces the kill switch', async () => {
        const policyRepository = makeMemoryProcessPolicyRepository()
        await policyRepository.updatePolicy(claims, {
            runAsUid: 2000,
            runAsGid: 3000,
            maxCpuNano: 250_000_000,
            maxMemoryBytes: 134_217_728,
        })
        const h = makeWorkerHarness({ policyRepository })
        const job = makeJobRow({ payload: makeScheduleJobPayload() })
        await h.repo.insertJob(job)
        const captured: Array<{
            readonly User?: string
            readonly seccompProfile?: string
            readonly HostConfig?: {
                readonly NanoCpus?: number
                readonly Memory?: number
                readonly MemorySwap?: number
                readonly CapDrop?: string[]
                readonly CapAdd?: string[]
                readonly SecurityOpt?: string[]
                readonly ReadonlyRootfs?: boolean
                readonly Privileged?: boolean
            }
        }> = []
        overrideRunTask(h.engine, async (input) => {
            captured.push(input.spec as (typeof captured)[number])
            return {
                containerId: 'task-policy-1',
                exitCode: 0,
                output: 'ok',
                truncated: false,
                timedOut: false,
                durationMs: 1,
            }
        })
        const result = await h.run(h.worker.tick())
        expect(result.completed).toBe(1)
        expect(captured[0]).toMatchObject({
            User: '2000:3000',
            seccompProfile: 'RuntimeDefault',
            HostConfig: {
                NanoCpus: 250_000_000,
                Memory: 134_217_728,
                MemorySwap: 134_217_728,
                CapDrop: ['ALL'],
                CapAdd: [],
                ReadonlyRootfs: true,
                Privileged: false,
            },
        })
        expect(captured[0]?.HostConfig?.SecurityOpt).toContain(
            'no-new-privileges=true'
        )

        const killRepository = makeMemoryProcessPolicyRepository()
        await killRepository.updatePolicy(claims, { killSwitch: true })
        const blocked = makeWorkerHarness({
            policyRepository: killRepository,
        })
        const blockedJob = makeJobRow({
            name: 'kill-switched',
            maxAttempts: 3,
            payload: { kind: 'task', command: ['echo', 'blocked'] },
        })
        await blocked.repo.insertJob(blockedJob)
        const blockedResult = await blocked.run(blocked.worker.tick())
        expect(blockedResult).toMatchObject({
            claimed: 1,
            deadLettered: 1,
            retried: 0,
            failed: 1,
        })
        expect(blockedResult.outcomes[0]).toMatchObject({
            jobId: blockedJob.id,
            outcome: 'dead_lettered',
            code: 'kill_switch_enabled',
        })
        expect(blocked.repo.state.tasks).toHaveLength(0)
        const saved = blocked.repo.state.jobs.find(
            (row) => row.id === blockedJob.id
        )!
        expect(saved.status).toBe('failed')
        expect(saved.error).toContain('kill_switch_enabled:')
        expect(saved.result).toMatchObject({
            refusal: {
                code: 'kill_switch_enabled',
                dependency: 'process-kill-switch',
                manualPath:
                    'Operator → Runtime → workload process policy (disable kill switch)',
            },
        })
    })

    it('runs explicit task jobs, resolves deployment image fallback and updates schedule run on failure', async () => {
        const h = makeWorkerHarness()
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput(
                    'task-run',
                    {
                        kind: 'task',
                        command: ['node', '-e', '1'],
                        env: { FOO: 'bar' },
                        timeoutMs: 500,
                    },
                    { timeoutMs: 2000 }
                )
            )
        )
        const taskCalls: Array<{ timeoutMs: number; spec: { Env: string[] } }> =
            []
        overrideRunTask(h.engine, async (input) => {
            taskCalls.push({
                timeoutMs: input.timeoutMs,
                spec: { Env: input.spec.Env },
            })
            return {
                containerId: 'task-c1',
                exitCode: 0,
                output: 'task ok',
                truncated: false,
                timedOut: false,
                durationMs: 1,
            }
        })
        const result = await h.run(h.worker.tick())
        expect(result.completed).toBe(1)
        expect(taskCalls).toEqual([
            { timeoutMs: 500, spec: { Env: ['FOO=bar'] } },
        ])
        const task = h.repo.state.tasks[0]!
        expect(task).toMatchObject({
            image: JOBS_TEST_IMAGE_NAME,
            imageDigest: G04_TEST_IMAGE_DIGEST,
            command: ['node', '-e', '1'],
            status: 'succeeded',
            timeoutMs: 500,
            output: 'task ok',
        })
        expect(
            h.repo.state.jobs.find((row) => row.id === job.id)?.result
        ).toEqual({
            taskId: task.taskId,
            exitCode: 0,
            outputTruncated: false,
            timedOut: false,
        })

        // Explicit task image+digest is used and schedule runs update to failed on dead-letter.
        const failing = makeWorkerHarness()
        const scheduleJob = makeJobRow({
            name: 'nightly-fail',
            maxAttempts: 1,
            payload: makeScheduleJobPayload(),
        })
        await failing.repo.insertJob(scheduleJob)
        failing.repo.state.scheduleRuns.push(makeScheduleRunRow(scheduleJob))
        failing.engine.taskResult = {
            containerId: 'task-c2',
            exitCode: 2,
            output: 'token=supersecret failed',
            truncated: false,
            timedOut: false,
            durationMs: 2,
        }
        const failedResult = await failing.run(failing.worker.tick())
        expect(failedResult.deadLettered).toBe(1)
        expect(failedResult.outcomes[0]).toMatchObject({
            outcome: 'dead_lettered',
            code: 'job_failed',
        })
        const failedJob = failing.repo.state.jobs[0]!
        expect(failedJob.status).toBe('failed')
        expect(failedJob.result).toMatchObject({
            refusal: {
                code: 'job_failed',
                dependency: 'job-executor',
            },
        })
        expect(failedJob.error).toContain('job_failed:')
        expect(failedJob.error).toContain('[dependency: job-executor;')
        const failedTask = failing.repo.state.tasks[0]!
        expect(failedTask).toMatchObject({
            status: 'failed',
            exitCode: 2,
            error: 'exit_code_2',
        })
        expect(failedTask.output).not.toContain('supersecret')
        const failedRun = failing.repo.state.scheduleRuns[0]!
        expect(failedRun.status).toBe('failed')
        expect(failedRun.finishedAt).toBeInstanceOf(Date)
        expect(failedRun.error).toContain('job_failed')

        const timedOut = makeWorkerHarness()
        await timedOut.run(
            timedOut.jobs.enqueue(
                claims,
                enqueueInput(
                    'task-timeout',
                    { kind: 'task', command: ['sleep', '1'] },
                    { maxAttempts: 1 }
                )
            )
        )
        timedOut.engine.taskResult = {
            containerId: 'task-c3',
            exitCode: -1,
            output: '',
            truncated: false,
            timedOut: true,
            durationMs: 10,
        }
        const timeoutResult = await timedOut.run(timedOut.worker.tick())
        expect(timeoutResult.outcomes[0]).toMatchObject({
            outcome: 'dead_lettered',
            code: 'job_timed_out',
        })
        expect(timedOut.repo.state.tasks[0]).toMatchObject({
            status: 'timed_out',
            timedOut: true,
            error: 'timeout',
        })

        // Explicit image+digest task bypasses deployment image lookup.
        const explicit = makeWorkerHarness()
        await explicit.run(
            explicit.jobs.enqueue(
                claims,
                enqueueInput('task-image', {
                    kind: 'task',
                    command: ['echo', 'x'],
                    image: 'custom.example/app',
                    imageDigest: G04_TEST_IMAGE_DIGEST,
                })
            )
        )
        await explicit.run(explicit.worker.tick())
        expect(explicit.repo.state.tasks[0]).toMatchObject({
            image: 'custom.example/app',
            imageDigest: G04_TEST_IMAGE_DIGEST,
            status: 'succeeded',
        })
    })

    it('dead-letters unknown kinds and node-targeted payloads with typed refusals', async () => {
        const h = makeWorkerHarness()
        const unknown = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput(
                    'unknown-kind',
                    { kind: 'mystery' },
                    { maxAttempts: 5 }
                )
            )
        )
        const result = await h.run(h.worker.tick())
        expect(result.deadLettered).toBe(1)
        expect(result.retried).toBe(0)
        expect(result.outcomes[0]).toMatchObject({
            jobId: unknown.id,
            outcome: 'dead_lettered',
            code: 'unsupported_job_kind',
        })
        const saved = h.repo.state.jobs.find((row) => row.id === unknown.id)!
        expect(saved.status).toBe('failed')
        expect(saved.attempts).toBe(1)
        expect(saved.result).toEqual({
            refusal: {
                code: 'unsupported_job_kind',
                dependency: 'job-executor',
                manualPath: JOB_EXECUTOR_MANUAL_PATH,
                message: expect.any(String),
            },
        })
        expect(saved.error).toContain('unsupported_job_kind:')
        expect(saved.error).toContain('[dependency: job-executor;')
        expect(saved.error).toContain(
            `manual path: ${JOB_EXECUTOR_MANUAL_PATH}`
        )
        expect(h.repo.attempts[0]).toMatchObject({
            status: 'failed',
            error: saved.error,
        })
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.job.failed'
        )
        expect(h.repo.state.events.map((event) => event.type)).not.toContain(
            'app.job.retried'
        )
        expect(h.repo.state.audits.map((audit) => audit.action)).toContain(
            'jobs.worker.dead_letter'
        )

        const noEnv = makeWorkerHarness({
            nodeTransport: liveJobNodeAdminTransportPort({}),
        })
        await noEnv.run(
            noEnv.jobs.enqueue(
                claims,
                enqueueInput(
                    'node-job',
                    {
                        kind: 'task',
                        command: ['echo', 'node'],
                        placement: 'node',
                        image: JOBS_TEST_IMAGE_NAME,
                        imageDigest: JOBS_TEST_IMAGE_DIGEST,
                    },
                    { maxAttempts: 4 }
                )
            )
        )
        const noEnvResult = await noEnv.run(noEnv.worker.tick())
        expect(noEnvResult.deadLettered).toBe(1)
        expect(noEnvResult.outcomes[0]?.code).toBe('job_executor_unavailable')
        expect(noEnv.repo.state.jobs[0]?.result).toMatchObject({
            refusal: {
                code: 'job_executor_unavailable',
                dependency: 'node-admin-transport',
                manualPath: expect.stringContaining('NODE_AGENT_ADMIN_SOCKETS'),
            },
        })
        expect(noEnv.engine.calls).not.toContain('runTask')

        const mapped = makeWorkerHarness({
            nodeTransport: liveJobNodeAdminTransportPort({
                NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
                    node_a: '/run/node-a.sock',
                }),
            }),
        })
        await mapped.run(
            mapped.jobs.enqueue(
                claims,
                enqueueInput(
                    'node-job-mapped',
                    {
                        kind: 'task',
                        command: ['echo', 'node'],
                        placement: 'node',
                        image: JOBS_TEST_IMAGE_NAME,
                        imageDigest: JOBS_TEST_IMAGE_DIGEST,
                    },
                    { maxAttempts: 1 }
                )
            )
        )
        const mappedResult = await mapped.run(mapped.worker.tick())
        expect(mappedResult.deadLettered).toBe(1)
        expect(mappedResult.outcomes[0]?.code).toBe(
            'node_agent_executor_unavailable'
        )
        expect(mapped.repo.state.jobs[0]?.result).toMatchObject({
            refusal: {
                code: 'node_agent_executor_unavailable',
                dependency: 'node-admin-transport',
            },
        })
        expect(mapped.engine.calls).not.toContain('runTask')
    })

    it('retries engine unavailability and dead-letters at maxAttempts with refusal details', async () => {
        const h = makeWorkerHarness()
        h.engine.failTask = true
        const retryJob = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('engine-retry', {
                    kind: 'task',
                    command: ['echo', 'retry'],
                })
            )
        )
        const retryResult = await h.run(h.worker.tick())
        expect(retryResult).toMatchObject({
            claimed: 1,
            completed: 0,
            retried: 1,
            deadLettered: 0,
            abandoned: 0,
        })
        const retried = h.repo.state.jobs.find((row) => row.id === retryJob.id)!
        expect(retried.status).toBe('queued')
        expect(retried.runAt).toEqual(new Date(JOBS_TEST_NOW.getTime() + 1000))
        expect(retried.result).toBeNull()
        expect(retried.error).toContain('process_engine_unavailable:')
        expect(retried.error).toContain('[dependency: process-engine;')
        expect(retried.error).toContain(
            `manual path: ${PROCESS_ENGINE_MANUAL_PATH}`
        )
        expect(h.repo.state.tasks[0]).toMatchObject({
            status: 'failed',
            error: 'task failed',
        })
        expect(h.repo.state.audits.map((audit) => audit.action)).toContain(
            'jobs.worker.fail'
        )
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.job.retried'
        )

        const terminal = makeWorkerHarness()
        terminal.engine.failTask = true
        const deadJob = await terminal.run(
            terminal.jobs.enqueue(
                claims,
                enqueueInput(
                    'engine-dead',
                    { kind: 'task', command: ['echo', 'dead'] },
                    { maxAttempts: 1 }
                )
            )
        )
        const deadResult = await terminal.run(terminal.worker.tick())
        expect(deadResult.deadLettered).toBe(1)
        expect(deadResult.retried).toBe(0)
        const deadSaved = terminal.repo.state.jobs.find(
            (row) => row.id === deadJob.id
        )!
        expect(deadSaved.status).toBe('failed')
        expect(deadSaved.result).toMatchObject({
            refusal: {
                code: 'process_engine_unavailable',
                dependency: 'process-engine',
                manualPath: PROCESS_ENGINE_MANUAL_PATH,
            },
        })
        expect(terminal.repo.state.events.map((event) => event.type)).toContain(
            'app.job.failed'
        )
    })
})

describe('runtime-app jobs worker heartbeat, cancellation and recovery', () => {
    it('abandons without a terminal write on lease_lost during heartbeat', async () => {
        const h = makeWorkerHarness({
            workerConfig: {
                concurrency: 1,
                heartbeatMs: 5,
                leaseMs: 1000,
            },
        })
        const pending = deferred<ProcessTaskRunResult>()
        let started = false
        overrideRunTask(h.engine, () => {
            started = true
            return pending.promise
        })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('lease-lost', {
                    kind: 'task',
                    command: ['echo', 'slow'],
                })
            )
        )
        const tickPromise = h.run(h.worker.tick())
        await wait(10)
        expect(started).toBe(true)
        const index = h.repo.state.jobs.findIndex((row) => row.id === job.id)
        const row = h.repo.state.jobs[index]!
        h.repo.state.jobs[index] = {
            ...row,
            leaseOwner: 'other-worker',
        }
        const result = await tickPromise
        pending.resolve({
            containerId: 'c',
            exitCode: 0,
            output: 'ok',
            truncated: false,
            timedOut: false,
            durationMs: 1,
        })
        expect(result).toMatchObject({
            claimed: 1,
            completed: 0,
            failed: 0,
            abandoned: 1,
        })
        expect(result.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'abandoned',
            code: 'lease_lost',
        })
        const saved = h.repo.state.jobs[index]!
        expect(saved.status).toBe('leased')
        expect(saved.result).toBeNull()
        expect(h.repo.state.audits.map((audit) => audit.action)).not.toContain(
            'jobs.worker.complete'
        )
        expect(h.repo.state.events.map((event) => event.type)).not.toContain(
            'app.job.completed'
        )
    })

    it('abandons after more than two missed heartbeat errors', async () => {
        const repo = makeStrictJobsRepository()
        const h = makeWorkerHarness({
            repo,
            workerConfig: {
                concurrency: 1,
                heartbeatMs: 2,
                leaseMs: 1000,
            },
        })
        Object.defineProperty(repo, 'heartbeatJob', {
            value: async () => {
                throw new Error('heartbeat blip')
            },
        })
        const pending = deferred<ProcessTaskRunResult>()
        overrideRunTask(h.engine, () => pending.promise)
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('missed-heartbeat', {
                    kind: 'task',
                    command: ['echo', 'slow'],
                })
            )
        )
        const result = await h.run(h.worker.tick())
        expect(result).toMatchObject({
            claimed: 1,
            abandoned: 1,
            completed: 0,
            failed: 0,
        })
        expect(h.repo.state.jobs.find((row) => row.id === job.id)?.status).toBe(
            'leased'
        )
        expect(h.repo.state.audits.map((audit) => audit.action)).not.toContain(
            'jobs.worker.complete'
        )
    })

    it('never overwrites a cancelled job when the worker finishes later', async () => {
        const h = makeWorkerHarness({
            workerConfig: { concurrency: 1, heartbeatMs: 10_000 },
        })
        const pending = deferred<ProcessTaskRunResult>()
        let started = deferred<void>()
        overrideRunTask(h.engine, () => {
            started.resolve()
            return pending.promise
        })
        const job = await h.run(
            h.jobs.enqueue(
                claims,
                enqueueInput('cancel-race', {
                    kind: 'task',
                    command: ['echo', 'slow'],
                })
            )
        )
        const tickPromise = h.run(h.worker.tick())
        await started.promise
        await h.run(h.jobs.cancel(claims, job.id))
        pending.resolve({
            containerId: 'c',
            exitCode: 0,
            output: 'ok',
            truncated: false,
            timedOut: false,
            durationMs: 1,
        })
        const result = await tickPromise
        expect(result).toMatchObject({
            claimed: 1,
            completed: 0,
            failed: 0,
            abandoned: 1,
        })
        expect(result.outcomes[0]).toMatchObject({
            jobId: job.id,
            outcome: 'abandoned',
            code: 'stale_worker_result',
        })
        const saved = h.repo.state.jobs.find((row) => row.id === job.id)!
        expect(saved.status).toBe('cancelled')
        expect(saved.result).toBeNull()
        expect(h.repo.state.audits.map((audit) => audit.action)).not.toContain(
            'jobs.worker.complete'
        )
        expect(h.repo.state.events.map((event) => event.type)).not.toContain(
            'app.job.completed'
        )
    })

    it('recovers expired leases and expires due jobs with audit on tick', async () => {
        const h = makeWorkerHarness({
            workerConfig: { batchSize: 10, concurrency: 2 },
        })
        const normal = makeJobRow({
            name: 'recoverable',
            status: 'leased',
            attempts: 1,
            maxAttempts: 2,
            leaseOwner: 'dead-worker',
            leaseExpiresAt: new Date(JOBS_TEST_NOW.getTime() - 1000),
            heartbeatAt: new Date(JOBS_TEST_NOW.getTime() - 5000),
        })
        const leasedTtl = makeJobRow({
            name: 'leased-ttl',
            status: 'leased',
            attempts: 1,
            maxAttempts: 2,
            leaseOwner: 'dead-worker',
            leaseExpiresAt: new Date(JOBS_TEST_NOW.getTime() - 2000),
            expiresAt: new Date(JOBS_TEST_NOW.getTime() - 1000),
        })
        const queuedTtl = makeJobRow({
            name: 'queued-ttl',
            expiresAt: new Date(JOBS_TEST_NOW.getTime() - 1000),
        })
        await h.repo.insertJob(normal)
        await h.repo.insertJob(leasedTtl)
        await h.repo.insertJob(queuedTtl)
        const result = await h.run(h.worker.tick())
        expect(result).toMatchObject({
            recovered: 2,
            expired: 1,
            claimed: 0,
        })
        const recovered = h.repo.state.jobs.find((row) => row.id === normal.id)!
        expect(recovered.status).toBe('queued')
        expect(recovered.error).toBe('lease_expired')
        expect(recovered.runAt.getTime()).toBe(JOBS_TEST_NOW.getTime() + 1000)
        const leasedExpired = h.repo.state.jobs.find(
            (row) => row.id === leasedTtl.id
        )!
        expect(leasedExpired).toMatchObject({
            status: 'failed',
            error: 'ttl_expired',
        })
        const queuedExpired = h.repo.state.jobs.find(
            (row) => row.id === queuedTtl.id
        )!
        expect(queuedExpired).toMatchObject({
            status: 'failed',
            error: 'ttl_expired',
        })
        const actions = h.repo.state.audits.map((audit) => audit.action)
        expect(
            actions.filter((action) => action === 'jobs.worker.recover')
        ).toHaveLength(2)
        expect(
            actions.filter((action) => action === 'jobs.worker.expire')
        ).toHaveLength(1)
        expect(h.repo.state.events.map((event) => event.type)).toEqual(
            expect.arrayContaining(['app.job.retried', 'app.job.failed'])
        )
        const recoverAudits = h.repo.state.audits.filter(
            (audit) => audit.action === 'jobs.worker.recover'
        )
        expect(
            recoverAudits.find((audit) => audit.metadata?.jobId === normal.id)
                ?.metadata?.error
        ).toBe('lease_expired')
        expect(
            recoverAudits.find(
                (audit) => audit.metadata?.jobId === leasedTtl.id
            )?.metadata?.error
        ).toBe('ttl_expired')
        expect(
            h.repo.state.events.find(
                (event) =>
                    event.type === 'app.job.failed' &&
                    event.payload.jobId === leasedTtl.id
            )?.payload.error
        ).toBe('ttl_expired')
    })
})
