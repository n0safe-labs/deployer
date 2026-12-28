import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    JobQueueDeadLetterReplayInput,
    JobQueueEnqueueInput,
    JobQueueScheduleInput,
} from '@deployer/jobs-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { InvalidScheduleFailure } from '../jobs.errors'
import { JobQueueRepository } from '../repositories/job-queue.repository'
import { JobQueueService } from './job-queue.service'

const NOW = new Date('2026-01-01T00:00:00.000Z')

const job = {
    id: '11111111-1111-4111-8111-111111111111',
    queue: 'emails',
    kind: 'send',
    status: 'queued',
    idempotencyKey: 'key-1',
    payload: { to: 'a@example.com' },
    priority: 0,
    attempts: 0,
    maxAttempts: 5,
    availableAt: NOW.toISOString(),
    workerId: null,
    lockToken: null,
    leaseExpiresAt: null,
    lastHeartbeatAt: null,
    startedAt: null,
    completedAt: null,
    lastError: null,
    result: null,
    scheduleId: null,
    scheduledFor: null,
    metadata: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
} as const

const schedule = {
    id: '22222222-2222-4222-8222-222222222222',
    queue: 'emails',
    name: 'digest',
    kind: 'send-digest',
    payload: {},
    scheduleKind: 'interval',
    expression: '15m',
    timezone: 'UTC',
    enabled: true,
    nextRunAt: '2026-01-01T00:15:00.000Z',
    lastRunAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
} as const

function makeFakeRepository() {
    return {
        enqueue: vi.fn((_input: JobQueueEnqueueInput) =>
            Effect.succeed({ job, deduplicated: false })
        ),
        replayDeadLetter: vi.fn((_input: JobQueueDeadLetterReplayInput) =>
            Effect.succeed(null)
        ),
        upsertSchedule: vi.fn(
            (_input: JobQueueScheduleInput, _nextRunAt: Date) =>
                Effect.succeed({ schedule })
        ),
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, JobQueueRepository | DatabasePort>,
    fake: ReturnType<typeof makeFakeRepository>
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(JobQueueRepository, fake as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        ) as Effect.Effect<A, E, never>
    )
}

describe('JobQueueService', () => {
    const service = new JobQueueService.live()

    it('computes nextRunAt and passes a Date to the repository on schedule upsert', async () => {
        const fake = makeFakeRepository()
        const input = {
            queue: 'emails',
            name: 'digest',
            kind: 'send-digest',
            schedule: { kind: 'interval' as const, expression: '15m' },
        }
        const before = Date.now()

        const output = await run(service.schedulesUpsert(input), fake)

        const after = Date.now()
        expect(output).toEqual({ schedule })
        expect(fake.upsertSchedule).toHaveBeenCalledOnce()
        const call = fake.upsertSchedule.mock.calls[0]
        expect(call).toBeDefined()
        if (call === undefined) return
        const [forwardedInput, nextRunAt] = call
        expect(forwardedInput).toEqual(input)
        expect(nextRunAt).toBeInstanceOf(Date)
        expect(nextRunAt.getTime()).toBeGreaterThanOrEqual(
            before + 15 * 60 * 1000
        )
        expect(nextRunAt.getTime()).toBeLessThanOrEqual(after + 15 * 60 * 1000)
    })

    it('fails with InvalidScheduleFailure for an invalid cron expression', async () => {
        const fake = makeFakeRepository()
        const outcome = await run(
            Effect.result(
                service.schedulesUpsert({
                    queue: 'emails',
                    name: 'digest',
                    kind: 'send-digest',
                    schedule: {
                        kind: 'cron',
                        expression: 'not a cron',
                    },
                })
            ),
            fake
        )

        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure).toBeInstanceOf(InvalidScheduleFailure)
            expect(outcome.failure.kind).toBe('validation')
            expect(outcome.failure.publicMessage()).toContain(
                'Invalid schedule:'
            )
        }
        expect(fake.upsertSchedule).not.toHaveBeenCalled()
    })

    it('delegates queue operations to the repository', async () => {
        const fake = makeFakeRepository()

        const enqueueInput = {
            queue: 'emails',
            kind: 'send',
            payload: { to: 'a@example.com' },
        }
        const enqueued = await run(service.enqueue(enqueueInput), fake)
        expect(enqueued).toEqual({ job, deduplicated: false })
        expect(fake.enqueue).toHaveBeenCalledWith(enqueueInput)

        const replayInput = { id: job.id }
        const replayed = await run(service.deadLettersReplay(replayInput), fake)
        expect(replayed).toBeNull()
        expect(fake.replayDeadLetter).toHaveBeenCalledWith(replayInput)
    })
})
