import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'
import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

import { ServiceScheduleService } from './service-schedule.service'

const schedule = (
    overrides: Partial<ServiceSchedule> = {}
): ServiceSchedule => ({
    id: 'schedule-1',
    serviceId: 'service-1',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'node scripts/backup.js',
    steps: null,
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'run_once',
    retryBackoffSeconds: 0,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
    rowVersion: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const runRow = (
    overrides: Partial<ServiceScheduleRun> = {}
): ServiceScheduleRun => ({
    id: 'run-1',
    scheduleId: 'schedule-1',
    status: 'queued',
    trigger: 'manual',
    actor: 'user-1',
    scheduledFor: null,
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
    ...overrides,
})

function harness(input: {
    readonly found: ServiceSchedule | null
    readonly list?: readonly ServiceSchedule[]
    readonly runs?: readonly ServiceScheduleRun[]
    readonly startRun?: (input: {
        readonly scheduleId: string
        readonly trigger: string
        readonly actor: string | null
        readonly scheduledFor: Date | null
        readonly replaceRunId?: string | null
    }) => Effect.Effect<ServiceScheduleRun | null>
}) {
    const repository = {
        find: vi.fn(() => Effect.succeed(input.found)),
        list: vi.fn(() =>
            Effect.succeed([
                ...(input.list ?? (input.found === null ? [] : [input.found])),
            ])
        ),
        listRuns: vi.fn(() => Effect.succeed([...(input.runs ?? [])])),
        findServiceProject: vi.fn(() => Effect.succeed('project-1')),
        listRunning: vi.fn(() => Effect.succeed([])),
        createRun: vi.fn(() => Effect.succeed(runRow({ status: 'skipped' }))),
        pause: vi.fn(() =>
            Effect.succeed(
                schedule({
                    pausedAt: new Date(),
                    pausedBy: 'user-1',
                })
            )
        ),
        resume: vi.fn(() => Effect.succeed(schedule())),
    }
    const runner = {
        startRun: input.startRun
            ? vi.fn(input.startRun)
            : vi.fn(() => Effect.succeed(runRow())),
        executeRun: vi.fn(() => Effect.void),
    }
    const peer = {
        call: vi.fn(() =>
            Effect.succeed({
                access: {
                    ownerId: 'user-1',
                    collaboratorRole: null,
                },
            })
        ),
    }
    const wakeup = {
        publish: vi.fn(() => Effect.void),
        await: vi.fn(() => Effect.never),
        ring: vi.fn(() => Effect.void),
    }
    return { repository, runner, peer, wakeup }
}

type Harness = ReturnType<typeof harness>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    h: Harness
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(ServiceScheduleRepository, h.repository as never),
        Effect.provideService(ServiceScheduleRunner, h.runner as never),
        Effect.provideService(ServiceScheduleWakeup, h.wakeup as never)
    ) as Effect.Effect<A, E>
}

const service = (peer: unknown) => new ServiceScheduleService.live(peer as never)

describe('ServiceScheduleService runNow', () => {
    it('refuses a manual run of a paused schedule with schedule_paused and starts nothing', async () => {
        const h = harness({
            found: schedule({
                pausedAt: new Date('2026-01-01T01:00:00.000Z'),
                pausedBy: 'user-9: operator hold',
            }),
        })

        const exit = await Effect.runPromiseExit(
            provide(
                service(h.peer).runNow({
                    id: 'schedule-1',
                    trigger: 'manual',
                    requesterId: 'user-1',
                }),
                h
            )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect((failure as RuntimeInvalid).reason).toContain('schedule_paused')
        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.repository.createRun).not.toHaveBeenCalled()
    })

    it('attributes a manual run to its actor and consumes no slot', async () => {
        const h = harness({ found: schedule() })

        const view = await Effect.runPromise(
            provide(
                service(h.peer).runNow({
                    id: 'schedule-1',
                    trigger: 'manual',
                    requesterId: 'user-1',
                }),
                h
            )
        )

        expect(h.runner.startRun).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleId: 'schedule-1',
                trigger: 'manual',
                actor: 'user-1',
                scheduledFor: null,
            })
        )
        expect(view.actor).toBe('user-1')
        expect(view.scheduledFor).toBeNull()
        expect(view.trigger).toBe('manual')
    })

    it('reports a conflict instead of a duplicate run when the slot is already claimed', async () => {
        const h = harness({
            found: schedule(),
            startRun: () => Effect.succeed(null),
        })

        const exit = await Effect.runPromiseExit(
            provide(
                service(h.peer).runNow({
                    id: 'schedule-1',
                    trigger: 'manual',
                    requesterId: 'user-1',
                }),
                h
            )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(RuntimeConflict)
        expect(h.wakeup.publish).not.toHaveBeenCalled()
    })
})

describe('ServiceScheduleService pause and resume', () => {
    it('pausing an already paused schedule returns it unchanged without a second write', async () => {
        const pausedAt = new Date('2026-01-01T01:00:00.000Z')
        const h = harness({
            found: schedule({ pausedAt, pausedBy: 'user-9' }),
        })

        const view = await Effect.runPromise(
            provide(
                service(h.peer).pause({ id: 'schedule-1', requesterId: 'user-1' }),
                h
            )
        )

        expect(view.pausedAt).toBe(pausedAt.toISOString())
        expect(h.repository.pause).not.toHaveBeenCalled()
    })

    it('records who paused the schedule', async () => {
        const h = harness({ found: schedule() })

        const view = await Effect.runPromise(
            provide(
                service(h.peer).pause({
                    id: 'schedule-1',
                    reason: 'freeze window',
                    requesterId: 'user-1',
                }),
                h
            )
        )

        expect(h.repository.pause).toHaveBeenCalledWith(
            'schedule-1',
            expect.objectContaining({
                actor: 'user-1',
                reason: 'freeze window',
            })
        )
        expect(view.pausedAt).not.toBeNull()
        expect(h.wakeup.publish).toHaveBeenCalled()
    })
})

describe('ServiceScheduleService workload reads', () => {
    it('lists only schedules of the token service without requester access checks', async () => {
        const own = schedule({
            id: 'schedule-own',
            serviceId: 'service-1',
            steps: [
                {
                    name: 'backup',
                    image: 'ghcr.io/acme/api:abc',
                    command: 'bun run backup',
                    env: { SECRET: 'do-not-expose' },
                    timeoutSeconds: 120,
                },
            ],
            command: null,
        })
        const foreign = schedule({
            id: 'schedule-foreign',
            serviceId: 'service-2',
        })
        const h = harness({ found: own, list: [own, foreign] })

        const views = await Effect.runPromise(
            provide(service(h.peer).listForWorkload('service-1'), h)
        )

        expect(h.repository.list).toHaveBeenCalledWith('service-1')
        expect(views.map((view) => view.id)).toEqual(['schedule-own'])
        expect(views[0]).toMatchObject({
            id: 'schedule-own',
            serviceId: 'service-1',
            nextRunAt: expect.any(String),
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        })
        expect(views[0]?.steps?.[0]).toMatchObject({
            name: 'backup',
            env: { SECRET: 'do-not-expose' },
        })
        expect(h.peer.call).not.toHaveBeenCalled()
        expect(h.repository.createRun).not.toHaveBeenCalled()
        expect(h.runner.startRun).not.toHaveBeenCalled()
    })

    it('passes the limit through and maps runs for the service schedule', async () => {
        const found = schedule()
        const run = runRow({
            id: 'run-2',
            status: 'success',
            trigger: 'clock',
            actor: null,
            scheduledFor: new Date('2026-01-01T02:00:00.000Z'),
            attempt: 2,
            startedAt: new Date('2026-01-01T02:00:01.000Z'),
            finishedAt: new Date('2026-01-01T02:00:05.000Z'),
            exitCode: 0,
            containerId: 'ctr-1',
            error: null,
            hasLogs: true,
            createdAt: new Date('2026-01-01T02:00:00.000Z'),
        })
        const h = harness({ found, runs: [run] })

        const views = await Effect.runPromise(
            provide(
                service(h.peer).listRunsForWorkload({
                    serviceId: 'service-1',
                    scheduleId: 'schedule-1',
                    limit: 17,
                }),
                h
            )
        )

        expect(h.repository.find).toHaveBeenCalledWith('schedule-1')
        expect(h.repository.listRuns).toHaveBeenCalledWith('schedule-1', 17)
        expect(views).toEqual([
            {
                id: 'run-2',
                scheduleId: 'schedule-1',
                status: 'success',
                trigger: 'clock',
                actor: null,
                scheduledFor: '2026-01-01T02:00:00.000Z',
                attempt: 2,
                hasLogs: true,
                startedAt: '2026-01-01T02:00:01.000Z',
                finishedAt: '2026-01-01T02:00:05.000Z',
                exitCode: 0,
                containerId: 'ctr-1',
                error: null,
                stepResults: null,
                createdAt: '2026-01-01T02:00:00.000Z',
            },
        ])
        expect(h.repository.createRun).not.toHaveBeenCalled()
        expect(h.runner.startRun).not.toHaveBeenCalled()
    })

    it('answers NotFound for a schedule owned by another service and reads no runs', async () => {
        const h = harness({
            found: schedule({ serviceId: 'service-2' }),
            runs: [runRow()],
        })

        const exit = await Effect.runPromiseExit(
            provide(
                service(h.peer).listRunsForWorkload({
                    serviceId: 'service-1',
                    scheduleId: 'schedule-1',
                    limit: 50,
                }),
                h
            )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(RuntimeNotFound)
        expect(h.repository.listRuns).not.toHaveBeenCalled()
        expect(h.peer.call).not.toHaveBeenCalled()
    })

    it('answers NotFound for a missing schedule', async () => {
        const h = harness({ found: null })

        const exit = await Effect.runPromiseExit(
            provide(
                service(h.peer).listRunsForWorkload({
                    serviceId: 'service-1',
                    scheduleId: 'missing',
                    limit: 50,
                }),
                h
            )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(RuntimeNotFound)
        expect(h.repository.listRuns).not.toHaveBeenCalled()
    })
})
