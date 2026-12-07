import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ScheduleTickInput,
} from '../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from './service-schedule-runner.service'
import { ServiceScheduleScheduler } from './service-schedule-scheduler.service'

const MINUTE = 60_000

const schedule = (
    overrides: Partial<ServiceSchedule> = {}
): ServiceSchedule => ({
    id: 'schedule-1',
    serviceId: 'service-1',
    name: 'heartbeat',
    enabled: true,
    kind: 'interval',
    expression: '1m',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run beat',
    steps: null,
    retries: 0,
    timeoutSeconds: 60,
    ttlSeconds: 600,
    rowVersion: 0,
    createdAt: new Date(Date.now() - 5 * MINUTE),
    updatedAt: new Date(Date.now() - 5 * MINUTE),
    ...overrides,
})

function harness(input: {
    readonly inputs: ScheduleTickInput[]
    readonly leader?: boolean
    readonly configured?: boolean
}) {
    const runs: { scheduleId: string; trigger: string; status: string }[] = []
    const finished: { id: string; status: string }[] = []

    const repository = {
        listTickInputs: () => Effect.succeed(input.inputs),
        finishRun: vi.fn(
            (
                id: string,
                patch: { readonly status: 'failed' | 'success' | 'skipped' }
            ) => {
                finished.push({ id, status: patch.status })
                return Effect.succeed(null)
            }
        ),
        createRun: vi.fn(
            (run: {
                readonly scheduleId: string
                readonly trigger: string
                readonly status: string
            }) => {
                runs.push(run)
                return Effect.succeed({
                    id: `run-${String(runs.length)}`,
                    scheduleId: run.scheduleId,
                    status: run.status,
                    trigger: run.trigger,
                    startedAt: null,
                    finishedAt: null,
                    exitCode: null,
                    containerId: null,
                    error: null,
                    createdAt: new Date(),
                })
            }
        ),
    }

    const runner = {
        startRun: vi.fn(() =>
            Effect.succeed({
                id: 'run-started',
                scheduleId: 'schedule-1',
                status: 'queued',
                trigger: 'clock',
                startedAt: null,
                finishedAt: null,
                exitCode: null,
                containerId: null,
                error: null,
                createdAt: new Date(),
            })
        ),
        executeRun: vi.fn(() => Effect.void),
    }

    const tick = () =>
        Effect.runPromise(
            new ServiceScheduleScheduler.live().runTick().pipe(
                Effect.provideService(
                    ServiceScheduleRepository,
                    repository as never
                ),
                Effect.provideService(ServiceScheduleRunner, runner as never),
                Effect.provideService(LocalNodeConfig, {
                    find: () =>
                        Effect.succeed(
                            input.configured === false
                                ? null
                                : { setupState: 'setup_done' }
                        ),
                } as never),
                Effect.provideService(ControlPlaneLeaderService, {
                    isLeader: () => input.leader === true,
                    tryAcquire: () => Effect.succeed(input.leader === true),
                    release: () => Effect.void,
                } as never)
            ) as Effect.Effect<never>
        )

    return { tick, runs, finished, runner, repository }
}

describe('ServiceScheduleScheduler tick', () => {
    it('claims and starts a due schedule on the leader', async () => {
        const h = harness({
            inputs: [{ schedule: schedule(), lastRunAt: null, running: [] }],
            leader: true,
        })

        await h.tick()

        expect(h.runner.startRun).toHaveBeenCalledTimes(1)
        expect(h.runner.startRun).toHaveBeenCalledWith({
            scheduleId: 'schedule-1',
            trigger: 'clock',
        })
    })

    it('runs nothing when the node is not configured', async () => {
        const h = harness({
            inputs: [{ schedule: schedule(), lastRunAt: null, running: [] }],
            leader: true,
            configured: false,
        })

        await h.tick()

        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.runs).toEqual([])
    })

    it('runs nothing when another replica holds the advisory lease', async () => {
        const h = harness({
            inputs: [{ schedule: schedule(), lastRunAt: null, running: [] }],
            leader: false,
        })

        await h.tick()

        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.runs).toEqual([])
    })

    it('does nothing while the next occurrence is still in the future', async () => {
        const h = harness({
            inputs: [
                {
                    schedule: schedule({ createdAt: new Date() }),
                    lastRunAt: null,
                    running: [],
                },
            ],
            leader: true,
        })

        await h.tick()

        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.runs).toEqual([])
    })

    it('skips a due schedule whose previous run is still inside its TTL', async () => {
        const h = harness({
            inputs: [
                {
                    schedule: schedule(),
                    lastRunAt: null,
                    running: [
                        {
                            id: 'run-old',
                            startedAt: new Date(Date.now() - MINUTE),
                            createdAt: new Date(Date.now() - 2 * MINUTE),
                        },
                    ],
                },
            ],
            leader: true,
        })

        await h.tick()

        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.runs).toEqual([
            { scheduleId: 'schedule-1', trigger: 'clock', status: 'skipped' },
        ])
    })

    it('settles a run that outlived its TTL and replaces it', async () => {
        const h = harness({
            inputs: [
                {
                    schedule: schedule({ overlap: 'replace', ttlSeconds: 60 }),
                    lastRunAt: null,
                    running: [
                        {
                            id: 'run-dead',
                            startedAt: new Date(Date.now() - 10 * MINUTE),
                            createdAt: new Date(Date.now() - 10 * MINUTE),
                        },
                    ],
                },
            ],
            leader: true,
        })

        await h.tick()

        expect(h.finished).toContainEqual({
            id: 'run-dead',
            status: 'failed',
        })
        expect(h.runner.startRun).toHaveBeenCalledWith(
            expect.objectContaining({ scheduleId: 'schedule-1' })
        )
    })
})
