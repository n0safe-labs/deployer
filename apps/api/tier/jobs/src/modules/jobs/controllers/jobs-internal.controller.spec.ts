import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { JobQueueService } from '../services/job-queue.service'

import { JobsInternalController } from './jobs-internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares', async () => {
    const { os } = await import('@orpc/server')
    const passThrough = () => os.$context().middleware(({ next }) => next())
    return { requireSystemActor: passThrough }
})

const NOW = '2026-01-01T00:00:00.000Z'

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
    availableAt: NOW,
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
    createdAt: NOW,
    updatedAt: NOW,
} as const

const deadLetter = {
    id: '33333333-3333-4333-8333-333333333333',
    jobId: job.id,
    queue: job.queue,
    kind: job.kind,
    payload: job.payload,
    reason: 'max_attempts_exceeded',
    attempts: 5,
    maxAttempts: 5,
    lastError: 'boom',
    movedAt: NOW,
    replayCount: 0,
    lastReplayAt: null,
    metadata: null,
} as const

const schedule = {
    id: '22222222-2222-4222-8222-222222222222',
    queue: 'emails',
    name: 'digest',
    kind: 'send-digest',
    payload: { template: 'weekly' },
    scheduleKind: 'cron',
    expression: '*/5 * * * *',
    timezone: 'UTC',
    enabled: true,
    nextRunAt: '2026-01-01T00:05:00.000Z',
    lastRunAt: null,
    createdAt: NOW,
    updatedAt: NOW,
} as const

const enqueueOutput = { job, deduplicated: false } as const
const deadLetterReplayOutput = { job, deadLetter } as const
const scheduleUpsertOutput = { schedule } as const

describe('JobsInternalController', () => {
    let controller: JobsInternalController
    let queue: {
        enqueue: ReturnType<typeof vi.fn>
        deadLettersReplay: ReturnType<typeof vi.fn>
        schedulesUpsert: ReturnType<typeof vi.fn>
        schedulesDelete: ReturnType<typeof vi.fn>
    }
    let context: { 'effect/context': Context.Context<JobQueueService> }

    beforeEach(() => {
        queue = {
            enqueue: vi.fn(() => Effect.succeed(enqueueOutput)),
            deadLettersReplay: vi.fn(() =>
                Effect.succeed(deadLetterReplayOutput)
            ),
            schedulesUpsert: vi.fn(() => Effect.succeed(scheduleUpsertOutput)),
            schedulesDelete: vi.fn(() => Effect.succeed({ deleted: true })),
        }
        context = effectContext(
            Context.empty().pipe(Context.add(JobQueueService, queue as never))
        )
        controller = new JobsInternalController()
    })

    function call<TOutput>(implementation: unknown, input: unknown) {
        return callProcedure<TOutput>(implementation, input, context)
    }

    it('forwards enqueue and returns the queue result', async () => {
        const input = {
            queue: 'emails',
            kind: 'send',
            payload: { to: 'a@example.com' },
            idempotencyKey: 'key-1',
        }

        const result = await call(controller.enqueue(), input)

        expect(result).toEqual(enqueueOutput)
        expect(queue.enqueue).toHaveBeenCalledWith(input)
    })

    it('forwards nested deadLetters.replay and returns the replayed job', async () => {
        const input = { id: deadLetter.id }

        const result = await call(controller.deadLettersReplay(), input)

        expect(result).toEqual(deadLetterReplayOutput)
        expect(queue.deadLettersReplay).toHaveBeenCalledWith(input)
    })

    it('forwards nested schedules.upsert and returns the schedule', async () => {
        const input = {
            queue: 'emails',
            name: 'digest',
            kind: 'send-digest',
            payload: { template: 'weekly' },
            schedule: {
                kind: 'cron',
                expression: '*/5 * * * *',
                timezone: 'UTC',
            },
            enabled: true,
        }

        const result = await call(controller.schedulesUpsert(), input)

        expect(result).toEqual(scheduleUpsertOutput)
        expect(queue.schedulesUpsert).toHaveBeenCalledWith(input)
    })

    it('forwards schedules.delete and returns the deleted flag', async () => {
        const input = { queue: 'emails', name: 'digest' }

        const result = await call(controller.schedulesDelete(), input)

        expect(result).toEqual({ deleted: true })
        expect(queue.schedulesDelete).toHaveBeenCalledWith(input)
    })
})
