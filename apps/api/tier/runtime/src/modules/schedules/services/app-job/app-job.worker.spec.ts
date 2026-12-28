import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EffectHost } from '@deployer/nest-effect'

import {
    AppJobRepository,
    type AppJob,
} from '../../repositories/app-job.repository'
import { ScheduleExecutor } from '../schedule-executor/schedule-executor.service'
import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'

import { AppJobsWorker, redactJobError } from './app-job.worker'

const job = (overrides: Partial<AppJob> = {}): AppJob => ({
    id: 'job-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    deploymentId: 'deployment-1',
    status: 'queued',
    command: 'bun run backup',
    payload: {},
    result: null,
    error: null,
    idempotencyKey: null,
    attempt: 1,
    maxAttempts: 1,
    timeoutSeconds: 60,
    ttlSeconds: 120,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    startedAt: null,
    finishedAt: null,
    expiresAt: new Date('2026-01-01T00:02:00.000Z'),
    ...overrides,
})

const okPlan = {
    ok: true as const,
    environment: 'production',
    plan: {
        containerName: 'deployer-schedule-1',
        steps: [],
        labels: {},
        networkMode: 'deployer-platform-overlay',
        ports: [],
        mounts: [],
        ttlMs: 120_000,
        attempts: 1,
        retryBackoffSeconds: 0,
        swarm: false,
        ledger: false,
    },
}

const executionResult = (overrides: Record<string, unknown> = {}) => ({
    exitCode: 0,
    containerId: 'container-1',
    error: null,
    timedOut: false,
    attempts: 1,
    durationMs: 12,
    steps: [],
    logExcerpt: null,
    ...overrides,
})

function harness(
    options: {
        readonly claimed?: AppJob | null
        readonly plan?: unknown
        readonly result?: ReturnType<typeof executionResult>
        readonly queued?: readonly string[]
    } = {}
) {
    const repository = {
        claim: vi.fn((_id: string, _now: Date) =>
            Effect.succeed(
                options.claimed === undefined ? job() : options.claimed
            )
        ),
        finish: vi.fn((_id: string, _patch: Record<string, unknown>) =>
            Effect.succeed(job())
        ),
        expireOverdue: vi.fn((_now: Date) => Effect.succeed(0)),
        listQueuedIds: vi.fn((_now: Date, _limit: number) =>
            Effect.succeed([...(options.queued ?? [])])
        ),
    }
    const runner = {
        planOneShot: vi.fn((_input: unknown, _runId: string) =>
            Effect.succeed(options.plan ?? okPlan)
        ),
    }
    const executor = {
        execute: vi.fn((_plan: unknown) =>
            Effect.succeed(options.result ?? executionResult())
        ),
    }
    const host = { fork: vi.fn() }
    return { repository, runner, executor, host }
}

type Harness = ReturnType<typeof harness>

const run = <A, E>(
    effect: Effect.Effect<A, E, unknown>,
    h: Harness,
    includeHost = false
): Promise<A> => {
    const provided = Effect.provideService(
        Effect.provideService(
            Effect.provideService(
                effect,
                AppJobRepository,
                h.repository as never
            ),
            ServiceScheduleRunner,
            h.runner as never
        ),
        ScheduleExecutor,
        h.executor as never
    )
    const complete = includeHost
        ? Effect.provideService(provided, EffectHost, h.host as never)
        : provided
    return Effect.runPromise(complete as unknown as Effect.Effect<A, E>)
}

const finishPatch = (h: Harness): Record<string, unknown> => {
    const call = h.repository.finish.mock.calls[0]
    if (call === undefined) throw new Error('finish was not called')
    return call[1]
}

const worker = () => new AppJobsWorker.live()

describe('AppJobsWorker.runJob', () => {
    it('settles a plan refusal as failed with a redacted bounded error', async () => {
        const h = harness({
            plan: {
                ok: false,
                reason: 'Service failed: Bearer super-secret-token and password=hunter2',
                environment: 'unknown',
            },
        })

        await run(worker().runJob('job-1'), h)

        expect(h.repository.claim).toHaveBeenCalledWith(
            'job-1',
            expect.any(Date)
        )
        expect(h.executor.execute).not.toHaveBeenCalled()
        const patch = finishPatch(h)
        expect(patch.status).toBe('failed')
        expect(String(patch.error)).not.toContain('super-secret-token')
        expect(String(patch.error)).not.toContain('hunter2')
        expect(String(patch.error)).toContain('[REDACTED]')
        expect(patch.finishedAt).toBeInstanceOf(Date)
    })

    it('records success with only exitCode, containerId and duration in result', async () => {
        const h = harness()

        await run(worker().runJob('job-1'), h)

        expect(h.runner.planOneShot).toHaveBeenCalledWith(
            expect.objectContaining({
                jobId: 'job-1',
                serviceId: 'service-1',
                command: 'bun run backup',
                timeoutSeconds: 60,
                ttlSeconds: 120,
                retries: 0,
            }),
            'job-1'
        )
        expect(h.repository.finish).toHaveBeenCalledWith('job-1', {
            status: 'succeeded',
            result: {
                exitCode: 0,
                containerId: 'container-1',
                durationMs: 12,
            },
            error: null,
            finishedAt: expect.any(Date),
        })
    })

    it('maps a non-zero exit to failed without exposing captured output', async () => {
        const h = harness({
            result: executionResult({
                exitCode: 3,
                error: 'step failed: DATABASE_URL=postgres://secret@db/app',
            }),
        })

        await run(worker().runJob('job-1'), h)

        const patch = finishPatch(h)
        expect(patch.status).toBe('failed')
        expect(patch.error).toBe('App job exited with code 3')
        expect(JSON.stringify(patch)).not.toContain('DATABASE_URL')
    })

    it('maps a timeout to a bounded timeout failure', async () => {
        const h = harness({
            result: executionResult({
                exitCode: -1,
                timedOut: true,
                error: 'killed after 60s',
            }),
        })

        await run(worker().runJob('job-1'), h)

        const patch = finishPatch(h)
        expect(patch.status).toBe('failed')
        expect(patch.error).toBe(
            'App job exceeded its timeout (60s) and was stopped'
        )
    })

    it('does nothing when the row was already claimed or expired', async () => {
        const h = harness({ claimed: null })

        await run(worker().runJob('job-1'), h)

        expect(h.runner.planOneShot).not.toHaveBeenCalled()
        expect(h.repository.finish).not.toHaveBeenCalled()
    })
})

describe('AppJobsWorker.sweep', () => {
    it('expires overdue rows and forks queued jobs', async () => {
        const h = harness({ queued: ['job-1', 'job-2'] })

        await run(worker().sweep(), h, true)

        expect(h.repository.expireOverdue).toHaveBeenCalledWith(
            expect.any(Date)
        )
        expect(h.host.fork).toHaveBeenCalledTimes(2)
        expect(h.host.fork).toHaveBeenNthCalledWith(
            1,
            'runtime/app-job/job-1',
            expect.anything()
        )
        expect(h.host.fork).toHaveBeenNthCalledWith(
            2,
            'runtime/app-job/job-2',
            expect.anything()
        )
    })

    it('tolerates a failed queued scan and still expires overdue rows', async () => {
        const h = harness()
        h.repository.listQueuedIds.mockImplementationOnce(() =>
            Effect.fail(new Error('db down') as never)
        )

        await run(worker().sweep(), h, true)

        expect(h.repository.expireOverdue).toHaveBeenCalled()
        expect(h.host.fork).not.toHaveBeenCalled()
    })
})

describe('redactJobError', () => {
    it('redacts credentials/control characters and truncates', () => {
        const redacted = redactJobError(
            `Bearer tok-value authorization: abc token=xyz\u0001${'x'.repeat(1000)}`
        )

        expect(redacted).not.toContain('tok-value')
        expect(redacted).not.toContain('abc')
        expect(redacted).not.toContain('xyz')
        expect(redacted.length).toBeLessThanOrEqual(500)
        expect(redacted.endsWith('...')).toBe(true)
    })
})
