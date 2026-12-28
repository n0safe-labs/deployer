import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    AppJobRepository,
    type AppJob,
} from '../../repositories/app-job.repository'

import {
    APP_JOB_TTL_GRACE_SECONDS,
    AppJobsService,
    MAX_ACTIVE_APP_JOBS_PER_SERVICE,
    MAX_APP_JOB_PAYLOAD_BYTES,
} from './app-job.service'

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

function harness(
    options: {
        readonly existing?: AppJob | null
        readonly active?: number
        readonly found?: AppJob | null
    } = {}
) {
    const repository = {
        enqueue: vi.fn(() => Effect.succeed({ job: job(), created: true })),
        findByIdempotencyKey: vi.fn(() =>
            Effect.succeed(options.existing ?? null)
        ),
        find: vi.fn(() => Effect.succeed(options.found ?? null)),
        countActive: vi.fn(() => Effect.succeed(options.active ?? 0)),
        expireOverdue: vi.fn(() => Effect.succeed(0)),
    }
    return { repository }
}

const service = () => new AppJobsService.live()

const provide = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    repository: ReturnType<typeof harness>['repository']
): Effect.Effect<A, E> =>
    effect.pipe(
        Effect.provideService(AppJobRepository, repository as never)
    ) as unknown as Effect.Effect<A, E>

const input = {
    serviceId: 'service-1',
    projectId: 'project-1',
    deploymentId: 'deployment-1',
    body: { command: 'bun run backup' },
}

describe('AppJobsService.enqueueForWorkload', () => {
    it('persists a queued job with defaults and returns the view', async () => {
        const h = harness()

        const view = await Effect.runPromise(
            provide(service().enqueueForWorkload(input), h.repository)
        )

        expect(h.repository.expireOverdue).toHaveBeenCalled()
        expect(h.repository.countActive).toHaveBeenCalledWith('service-1')
        expect(h.repository.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: 'service-1',
                projectId: 'project-1',
                deploymentId: 'deployment-1',
                command: 'bun run backup',
                payload: {},
                idempotencyKey: null,
                timeoutSeconds: 60,
                ttlSeconds: 60 + APP_JOB_TTL_GRACE_SECONDS,
            })
        )
        expect(view).toEqual({
            id: 'job-1',
            serviceId: 'service-1',
            deploymentId: 'deployment-1',
            status: 'queued',
            command: 'bun run backup',
            result: null,
            error: null,
            attempt: 1,
            maxAttempts: 1,
            timeoutSeconds: 60,
            ttlSeconds: 120,
            createdAt: '2026-01-01T00:00:00.000Z',
            startedAt: null,
            finishedAt: null,
            expiresAt: '2026-01-01T00:02:00.000Z',
        })
    })

    it('returns the existing job for a duplicate idempotency key without a second row', async () => {
        const existing = job({ id: 'existing-1', idempotencyKey: 'backup-1' })
        const h = harness({ existing })

        const view = await Effect.runPromise(
            provide(
                service().enqueueForWorkload({
                    ...input,
                    body: {
                        command: 'bun run backup',
                        idempotencyKey: 'backup-1',
                    },
                }),
                h.repository
            )
        )

        expect(h.repository.findByIdempotencyKey).toHaveBeenCalledWith(
            'service-1',
            'backup-1'
        )
        expect(h.repository.countActive).not.toHaveBeenCalled()
        expect(h.repository.enqueue).not.toHaveBeenCalled()
        expect(view.id).toBe('existing-1')
    })

    it('refuses when the per-service active quota is full', async () => {
        const h = harness({ active: MAX_ACTIVE_APP_JOBS_PER_SERVICE })

        const error = await Effect.runPromise(
            provide(service().enqueueForWorkload(input), h.repository).pipe(
                Effect.flip
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(h.repository.enqueue).not.toHaveBeenCalled()
    })

    it('rejects an oversized payload before touching the repository', async () => {
        const h = harness()
        const big = { blob: 'x'.repeat(MAX_APP_JOB_PAYLOAD_BYTES) }

        const error = await Effect.runPromise(
            provide(
                service().enqueueForWorkload({
                    ...input,
                    body: { command: 'echo hi', payload: big },
                }),
                h.repository
            ).pipe(Effect.flip)
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(h.repository.countActive).not.toHaveBeenCalled()
        expect(h.repository.enqueue).not.toHaveBeenCalled()
    })

    it('rejects blank command and out-of-range timeout', async () => {
        const h = harness()

        for (const body of [
            { command: '   ' },
            { command: 'echo hi', timeoutSeconds: 0 },
            { command: 'echo hi', timeoutSeconds: 3601 },
            { command: 'echo hi', idempotencyKey: ' '.repeat(1) },
        ]) {
            const error = await Effect.runPromise(
                provide(
                    service().enqueueForWorkload({ ...input, body }),
                    h.repository
                ).pipe(Effect.flip)
            )
            expect(error).toBeInstanceOf(RuntimeInvalid)
        }
        expect(h.repository.enqueue).not.toHaveBeenCalled()
    })
})

describe('AppJobsService.getForWorkload', () => {
    it('answers 404 for another service\u2019s job', async () => {
        const h = harness({ found: null })

        const error = await Effect.runPromise(
            provide(
                service().getForWorkload({
                    serviceId: 'service-1',
                    id: 'foreign',
                }),
                h.repository
            ).pipe(Effect.flip)
        )

        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(h.repository.find).toHaveBeenCalledWith('service-1', 'foreign')
        expect(h.repository.expireOverdue).toHaveBeenCalled()
    })

    it('maps dates to ISO strings for the token service row', async () => {
        const h = harness({
            found: job({
                status: 'succeeded',
                result: { exitCode: 0 },
                startedAt: new Date('2026-01-01T00:00:01.000Z'),
                finishedAt: new Date('2026-01-01T00:00:03.000Z'),
            }),
        })

        const view = await Effect.runPromise(
            provide(
                service().getForWorkload({
                    serviceId: 'service-1',
                    id: 'job-1',
                }),
                h.repository
            )
        )

        expect(view.status).toBe('succeeded')
        expect(view.result).toEqual({ exitCode: 0 })
        expect(view.startedAt).toBe('2026-01-01T00:00:01.000Z')
        expect(view.finishedAt).toBe('2026-01-01T00:00:03.000Z')
    })
})
