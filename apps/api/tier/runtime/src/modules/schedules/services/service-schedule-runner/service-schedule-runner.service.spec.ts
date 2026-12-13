import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EffectHost } from '@deployer/nest-effect'

import {
    ServiceScheduleRepository,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from './service-schedule-runner.service'

const SLOT = new Date('2026-01-01T03:00:00.000Z')

function runRow(): ServiceScheduleRun {
    return {
        id: 'run-1',
        scheduleId: 'schedule-1',
        status: 'queued',
        trigger: 'clock',
        actor: null,
        scheduledFor: SLOT,
        attempt: 1,
        startedAt: null,
        finishedAt: null,
        exitCode: null,
        containerId: null,
        error: null,
        stepResults: null,
        logExcerpt: null,
        hasLogs: false,
        createdAt: new Date('2026-01-01T03:00:00.000Z'),
    }
}

function harness(created: ServiceScheduleRun | null) {
    const repository = {
        createRun: vi.fn(() => Effect.succeed(created)),
        finishRun: vi.fn(() => Effect.succeed(null)),
    }
    const host = { fork: vi.fn() }
    return { repository, host }
}

type Harness = ReturnType<typeof harness>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    h: Harness
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(ServiceScheduleRepository, h.repository as never),
        Effect.provideService(EffectHost, h.host as never)
    ) as Effect.Effect<A, E>
}

const runner = () => new ServiceScheduleRunner.live()

describe('ServiceScheduleRunner startRun', () => {
    it('does not fork a second execution when the slot was already claimed', async () => {
        // The repository returns null when the partial unique index turns the
        // insert into a no-op: a peer already fired this occurrence.
        const h = harness(null)

        const result = await Effect.runPromise(
            provide(
                runner().startRun({
                    scheduleId: 'schedule-1',
                    trigger: 'clock',
                    actor: null,
                    scheduledFor: SLOT,
                }),
                h
            )
        )

        expect(result).toBeNull()
        expect(h.repository.createRun).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleId: 'schedule-1',
                scheduledFor: SLOT,
            })
        )
        expect(h.host.fork).not.toHaveBeenCalled()
    })

    it('forks exactly one execution for a freshly claimed slot', async () => {
        const h = harness(runRow())

        const result = await Effect.runPromise(
            provide(
                runner().startRun({
                    scheduleId: 'schedule-1',
                    trigger: 'clock',
                    actor: null,
                    scheduledFor: SLOT,
                }),
                h
            )
        )

        expect(result?.id).toBe('run-1')
        expect(h.host.fork).toHaveBeenCalledTimes(1)
        expect(h.host.fork).toHaveBeenCalledWith(
            'runtime/schedule-run/run-1',
            expect.anything()
        )
    })
})
