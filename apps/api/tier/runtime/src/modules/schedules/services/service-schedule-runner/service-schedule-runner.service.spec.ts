import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { EffectHost } from '@deployer/nest-effect'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { OperatorWebhookNotifier } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'
import { SwarmCluster } from '@deployer/swarm'

import { SERVICE_DRAFT_REASON } from '../../../deployment/rules/service-draft.guard'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../../schedule.ports'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

import { ServiceScheduleRunner } from './service-schedule-runner.service'

const SLOT = new Date('2026-01-01T03:00:00.000Z')

const scheduleRow = (): ServiceSchedule => ({
    id: 'schedule-1',
    serviceId: 'service-1',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run beat',
    steps: null,
    placement: { provider: 'docker' },
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'run_once',
    retryBackoffSeconds: 0,
    timeoutSeconds: 60,
    ttlSeconds: 600,
    rowVersion: 0,
    createdAt: new Date('2026-01-01T03:00:00.000Z'),
    updatedAt: new Date('2026-01-01T03:00:00.000Z'),
})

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

function executeHarness(serviceState: string | null | undefined) {
    const repository = {
        find: vi.fn(() => Effect.succeed(scheduleRow())),
        findServiceDeployState: vi.fn(() => Effect.succeed(serviceState)),
        findLatestWorkload: vi.fn(() => Effect.succeed(null)),
        finishRun: vi.fn(() => Effect.succeed(null)),
    }
    const notifier = { notify: vi.fn() }
    const wakeup = { publish: vi.fn(() => Effect.void) }
    const deployments = {
        getRuntimeConfigurationSeed: vi.fn(() => Promise.resolve(null)),
        resolveEnvironment: vi.fn(() => Promise.resolve(null)),
    }
    const effect = runner()
        .executeRun({ scheduleId: 'schedule-1', runId: 'run-1' })
        .pipe(
            Effect.provideService(
                ServiceScheduleRepository,
                repository as never
            ),
            Effect.provideService(OperatorWebhookNotifier, notifier as never),
            Effect.provideService(ServiceScheduleWakeup, wakeup as never),
            Effect.provideService(ScheduleDeploymentPort, deployments as never),
            Effect.provideService(
                RuntimeConfigurationAccessorService,
                {} as never
            ),
            Effect.provideService(DockerEngine, {} as never),
            Effect.provideService(SwarmCluster, {
                assertClusterReady: () => Effect.fail(new Error('no swarm')),
            } as never)
        ) as Effect.Effect<void>
    return { effect, repository, notifier, deployments }
}

describe('ServiceScheduleRunner draft service gate', () => {
    it('settles a draft service run as failed with the typed draft reason, never resolving the seed', async () => {
        const { effect, repository, notifier, deployments } =
            executeHarness('draft')

        await Effect.runPromise(effect)

        expect(repository.finishRun).toHaveBeenCalledWith(
            'run-1',
            expect.objectContaining({
                status: 'failed',
                error: SERVICE_DRAFT_REASON,
            })
        )
        expect(repository.findServiceDeployState).toHaveBeenCalledWith(
            'service-1'
        )
        expect(deployments.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
        expect(notifier.notify).toHaveBeenCalledWith(
            expect.objectContaining({
                event: 'schedule.failed',
                message: SERVICE_DRAFT_REASON,
            })
        )
    })

    it('allows an active service to proceed past the draft gate', async () => {
        const { effect, repository } = executeHarness('active')

        await Effect.runPromise(effect)

        expect(repository.finishRun).toHaveBeenLastCalledWith(
            'run-1',
            expect.objectContaining({
                status: 'failed',
                error: expect.stringContaining('no successful deployment'),
            })
        )
    })
})
