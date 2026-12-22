import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { RunnerEnvPort } from '../runners/runners.ports'
import { ServiceScheduleRepository } from '../schedules/repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../schedules/schedule.ports'
import { SERVICE_DRAFT_REASON } from '../deployment/rules/service-draft.guard'

import {
    dependencyMissing,
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorRefused,
} from './schedule-executor.errors'
import { ScheduleExecutorSource } from './schedule-executor.source'

import type { ExecutorSchedule } from './schedule-executor.rules'

const schedule: ExecutorSchedule = {
    id: '11111111-1111-4111-8111-111111111111',
    serviceId: '22222222-2222-4222-8222-222222222222',
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run backup',
    steps: null,
    placement: {
        provider: 'kubernetes',
        clusterId: 'cluster-a',
        namespace: 'jobs',
        jobName: 'nightly',
    },
    retries: 1,
    timeoutSeconds: 300,
    ttlSeconds: 600,
    rowVersion: 1,
}

function runResolve(serviceState: string | null | undefined) {
    const repository = {
        findServiceDeployState: vi.fn(() => Effect.succeed(serviceState)),
        findLatestWorkload: vi.fn(() => Effect.succeed(null)),
    }
    const deployments = {
        getRuntimeConfigurationSeed: vi.fn(() => Promise.resolve(null)),
        resolveEnvironment: vi.fn(() => Promise.resolve(null)),
    }
    const source = new ScheduleExecutorSource.live()
    return {
        repository,
        deployments,
        effect: source
            .resolve(schedule)
            .pipe(
                Effect.provideService(
                    ServiceScheduleRepository,
                    repository as never
                ),
                Effect.provideService(
                    ScheduleDeploymentPort,
                    deployments as never
                ),
                Effect.provideService(
                    RuntimeConfigurationAccessorService,
                    {} as never
                ),
                Effect.provideService(RunnerEnvPort, {} as never)
            ),
    }
}

describe('ScheduleExecutorSource draft service gate', () => {
    it('refuses a draft service with typed service_draft before reading the seed', async () => {
        const { effect, repository, deployments } = runResolve('draft')

        const error = await Effect.runPromise(effect).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(ScheduleExecutorRefused)
        expect((error as ScheduleExecutorRefused).code).toBe('service_draft')
        expect((error as ScheduleExecutorRefused).reason).toBe(
            SERVICE_DRAFT_REASON
        )
        expect(repository.findLatestWorkload).not.toHaveBeenCalled()
        expect(deployments.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
    })

    it('allows an active service to proceed to workload resolution', async () => {
        const { effect, deployments } = runResolve('active')

        const error = await Effect.runPromise(effect).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect((error as ScheduleExecutorDependencyMissing).dependency).toBe(
            'successful-deployment'
        )
        expect(deployments.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
    })

    it('treats absent state (legacy row) as deployable', async () => {
        const { effect } = runResolve(undefined)

        const error = await Effect.runPromise(effect).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect((error as ScheduleExecutorDependencyMissing).dependency).toBe(
            'successful-deployment'
        )
        expect(
            dependencyMissing({
                dependency: 'successful-deployment',
                manualPath: 'x',
                reason: 'y',
            })
        ).toBeInstanceOf(ScheduleExecutorDependencyMissing)
    })
})
