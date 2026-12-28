import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
    JobQueueReapOutput,
    JobQueueSchedule,
} from '@deployer/jobs-contracts'
import {
    BackgroundDatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    PRUNE_BATCH_SIZE,
    TERMINAL_RETENTION_MS,
    scheduleIdempotencyKey,
} from '../job-queue.policy'
import { JobQueueRepository } from '../repositories/job-queue.repository'
import {
    JobQueueMaintenanceService,
    type JobQueueMaintenanceRequirements,
} from './job-queue-maintenance.service'

const NOW = new Date('2026-01-01T00:00:00.000Z')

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
    nextRunAt: '2026-01-01T00:00:00.000Z',
    lastRunAt: null,
    createdAt: '2025-12-31T00:00:00.000Z',
    updatedAt: '2025-12-31T00:00:00.000Z',
} as const

function makeFakeRepository() {
    return {
        listDueSchedules: vi.fn(
            (_now: Date): Effect.Effect<JobQueueSchedule[], StorageFailure> =>
                Effect.succeed([schedule])
        ),
        materializeSchedule: vi.fn(
            (_input: {
                readonly schedule: JobQueueSchedule
                readonly scheduledFor: Date
                readonly nextRunAt: Date
                readonly now: Date
            }): Effect.Effect<boolean, StorageFailure> => Effect.succeed(true)
        ),
        reapExpiredLeases: vi.fn(
            (
                _input: Record<string, never>,
                _now?: Date
            ): Effect.Effect<JobQueueReapOutput, StorageFailure> =>
                Effect.succeed({ released: 0 })
        ),
        pruneTerminal: vi.fn(
            (
                _cutoff: Date,
                _limit: number
            ): Effect.Effect<number, StorageFailure> => Effect.succeed(0)
        ),
    }
}

function runWith(
    fake: ReturnType<typeof makeFakeRepository>,
    effect: Effect.Effect<void, never, JobQueueMaintenanceRequirements>
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(JobQueueRepository, fake as never),
            Effect.provideService(BackgroundDatabasePort, { db: {} } as never)
        ) as Effect.Effect<void, never, never>
    )
}

describe('JobQueueMaintenanceService', () => {
    let fake: ReturnType<typeof makeFakeRepository>
    let service: InstanceType<typeof JobQueueMaintenanceService.live>

    beforeEach(() => {
        fake = makeFakeRepository()
        service = new JobQueueMaintenanceService.live({
            intervalMs: 1000,
            now: () => NOW,
        })
    })

    it('materializes due schedules with the next occurrence and stable input', async () => {
        await runWith(fake, service.runOnce(NOW))
        await runWith(fake, service.runOnce(NOW))

        expect(fake.materializeSchedule).toHaveBeenCalledTimes(2)
        const scheduledFor = new Date(schedule.nextRunAt)
        const expectedNextRunAt = new Date('2026-01-01T00:05:00.000Z')
        const expectedInput = {
            schedule,
            scheduledFor,
            nextRunAt: expectedNextRunAt,
            now: NOW,
        }
        expect(fake.materializeSchedule.mock.calls[0]?.[0]).toEqual(
            expectedInput
        )
        expect(fake.materializeSchedule.mock.calls[1]?.[0]).toEqual(
            expectedInput
        )
        expect(scheduleIdempotencyKey(schedule.id, scheduledFor)).toBe(
            'schedule:22222222-2222-4222-8222-222222222222:2026-01-01T00:00:00.000Z'
        )
    })

    it('swallows reap and prune failures so later steps still run', async () => {
        fake.listDueSchedules.mockReturnValue(Effect.succeed([]))
        fake.reapExpiredLeases.mockReturnValue(
            Effect.fail(new StorageFailure({ cause: new Error('reap boom') }))
        )
        fake.pruneTerminal.mockReturnValue(
            Effect.fail(new StorageFailure({ cause: new Error('prune boom') }))
        )

        await expect(
            runWith(fake, service.runOnce(NOW))
        ).resolves.toBeUndefined()

        expect(fake.listDueSchedules).toHaveBeenCalledWith(NOW)
        expect(fake.reapExpiredLeases).toHaveBeenCalledWith({}, NOW)
        expect(fake.pruneTerminal).toHaveBeenCalledWith(
            new Date(NOW.getTime() - TERMINAL_RETENTION_MS),
            PRUNE_BATCH_SIZE
        )
        expect(fake.materializeSchedule).not.toHaveBeenCalled()
    })
})
