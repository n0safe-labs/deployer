import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    DeploymentRefused,
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'
import { SERVICE_DRAFT_REASON } from '../../../deployment/rules/service-draft.guard'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'
import { ServiceScheduleService } from './service-schedule.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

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
    placement: { provider: 'docker' },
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
    readonly found: ServiceSchedule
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
        findServiceProject: vi.fn(() => Effect.succeed('project-1')),
        findServiceDeployState: vi.fn(() => Effect.succeed('active')),
        findByName: vi.fn(() => Effect.succeed(null)),
        create: vi.fn(() => Effect.succeed(input.found)),
        update: vi.fn(() => Effect.succeed(input.found)),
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
    const access = {
        assertProjectAccess: vi.fn(() => Effect.succeed({ id: 'project-1' })),
    }
    const wakeup = {
        publish: vi.fn(() => Effect.void),
        await: vi.fn(() => Effect.never),
        ring: vi.fn(() => Effect.void),
    }
    return { repository, runner, access, wakeup }
}

type Harness = ReturnType<typeof harness>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    h: Harness
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(ServiceScheduleRepository, h.repository as never),
        Effect.provideService(ServiceScheduleRunner, h.runner as never),
        Effect.provideService(ProjectAccessService, h.access as never),
        Effect.provideService(ServiceScheduleWakeup, h.wakeup as never)
    ) as Effect.Effect<A, E>
}

const service = () => new ServiceScheduleService.live()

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
                service().runNow({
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
                service().runNow({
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
                service().runNow({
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

    it('refuses a manual run on a draft service after access with typed service_draft', async () => {
        const h = harness({ found: schedule() })
        h.repository.findServiceDeployState.mockReturnValue(
            Effect.succeed('draft')
        )

        const error = await Effect.runPromise(
            provide(
                service().runNow({
                    id: 'schedule-1',
                    trigger: 'manual',
                    requesterId: 'user-1',
                }),
                h
            )
        ).catch((failure: unknown) => failure)

        expect(error).toBeInstanceOf(DeploymentRefused)
        expect((error as DeploymentRefused).code).toBe('service_draft')
        expect((error as DeploymentRefused).reason).toBe(SERVICE_DRAFT_REASON)
        expect(h.access.assertProjectAccess).toHaveBeenCalled()
        expect(h.runner.startRun).not.toHaveBeenCalled()
        expect(h.repository.createRun).not.toHaveBeenCalled()
    })

    it('refuses create and update on a draft service with typed service_draft', async () => {
        const h = harness({ found: schedule() })
        h.repository.findServiceDeployState.mockReturnValue(
            Effect.succeed('draft')
        )

        const createError = await Effect.runPromise(
            provide(
                service().create({
                    serviceId: 'service-1',
                    requesterId: 'user-1',
                    body: {
                        name: 'nightly',
                        kind: 'cron',
                        expression: '0 3 * * *',
                    },
                }),
                h
            )
        ).catch((failure: unknown) => failure)
        expect(createError).toBeInstanceOf(DeploymentRefused)
        expect((createError as DeploymentRefused).code).toBe('service_draft')
        expect(h.repository.create).not.toHaveBeenCalled()

        const updateError = await Effect.runPromise(
            provide(
                service().update({
                    id: 'schedule-1',
                    requesterId: 'user-1',
                    body: {
                        expression: '0 4 * * *',
                        expectedRowVersion: 0,
                    },
                }),
                h
            )
        ).catch((failure: unknown) => failure)
        expect(updateError).toBeInstanceOf(DeploymentRefused)
        expect((updateError as DeploymentRefused).code).toBe('service_draft')
        expect(h.repository.update).not.toHaveBeenCalled()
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
                service().pause({ id: 'schedule-1', requesterId: 'user-1' }),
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
                service().pause({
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
