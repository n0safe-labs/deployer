import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import {
    DeploymentScaleService,
    resolveSwarmServiceName,
} from './deployment-scale.service'
import { DeploymentService } from '../deployment/deployment.service'

const latest = {
    id: 'dep-1',
    containerName: 'deployer-p-s',
    metadata: { swarmIdentity: { serviceName: 'deployer-p-s' } },
}

function setup(overrides?: {
    latest?: unknown
    scale?: ReturnType<typeof vi.fn>
    /** Per-environment replica bounds the fake resolver reports. */
    replicas?: { min: number; desired: number; max: number }
    /** The project settings the quota policy reads. */
    projectSettings?: Record<string, unknown> | null
}) {
    const assertServiceWriteAccess = vi.fn(() => Effect.void)
    const repository = {
        findLatestSuccessfulDeployment: vi.fn(() =>
            Effect.succeed(
                overrides?.latest === undefined ? latest : overrides.latest
            )
        ),
        getRuntimeConfigurationSeed: vi.fn(() =>
            Effect.succeed({
                projectId: '22222222-2222-4222-8222-222222222222',
                projectSettings: overrides?.projectSettings ?? null,
                service: { providerId: 'github' },
            })
        ),
    }
    const scale = overrides?.scale ?? vi.fn(() => Effect.void)
    const runningTask = { Status: { State: 'running' } }
    const docker = {
        swarmServices: {
            scale,
            inspect: vi.fn(() => Effect.succeed({ ID: 'svc-1' })),
            listTasks: vi.fn(() => Effect.succeed([runningTask, runningTask])),
        },
    }
    const bounds = overrides?.replicas ?? { min: 0, desired: 1, max: 10 }
    const accessor = {
        resolveForDeployment: vi.fn(() =>
            Effect.succeed({
                effective: { replicas: bounds },
            })
        ),
    }

    const run = (replicas = 2) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const scaling = yield* DeploymentScaleService
                return yield* scaling.scale({
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    replicas,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            }).pipe(
                Effect.provideService(
                    DeploymentScaleService,
                    new DeploymentScaleService.live()
                ),
                Effect.provideService(DeploymentService, {
                    assertServiceWriteAccess,
                } as never),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    RuntimeConfigurationAccessorService,
                    accessor as never
                ),
                Effect.provideService(ProjectAccessRepository, {} as never),
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return { run, scale, assertServiceWriteAccess, accessor }
}

describe('resolveSwarmServiceName', () => {
    it('reads the swarm identity written by the runner', () => {
        expect(resolveSwarmServiceName(latest)).toBe('deployer-p-s')
    })

    it('returns null for a non-swarm deployment', () => {
        expect(
            resolveSwarmServiceName({ containerName: 'x', metadata: null })
        ).toBeNull()
    })
})

describe('DeploymentScaleService', () => {
    it('scales the swarm service and reports running replicas', async () => {
        const { run, scale } = setup()

        const result = await run(2)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 2)
        expect(result).toMatchObject({
            serviceName: 'deployer-p-s',
            replicas: 2,
            runningReplicas: 2,
        })
    })

    it('requires write access before touching the engine', async () => {
        const { run, scale, assertServiceWriteAccess } = setup()

        await run()

        expect(assertServiceWriteAccess).toHaveBeenCalled()
        expect(scale).toHaveBeenCalled()
    })

    it('refuses a service with no successful deployment', async () => {
        const { run } = setup({ latest: null })

        await expect(run()).rejects.toBeInstanceOf(RuntimeNotFound)
    })

    it('refuses a deployment with no swarm identity', async () => {
        const { run } = setup({
            latest: { id: 'dep-1', containerName: 'x', metadata: null },
        })

        await expect(run()).rejects.toBeInstanceOf(RuntimeConflict)
    })

    it('refuses a replica count outside the environment rules (DEPLOY-060)', async () => {
        const { run, scale, accessor } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 1, desired: 1, max: 3 },
        })

        await expect(run(9)).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(accessor.resolveForDeployment).toHaveBeenCalledOnce()
        expect(scale).not.toHaveBeenCalled()
    })

    it('scales within the environment rules (DEPLOY-060)', async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 1, desired: 1, max: 3 },
        })

        await run(3)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 3)
    })

    it('refuses a scale above the project replica quota before touching the engine', async () => {
        const { run, scale } = setup({
            projectSettings: { maxReplicasPerService: 2 },
        })

        await expect(run(3)).rejects.toBeInstanceOf(RuntimeQuotaExceeded)
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a scale at the project replica quota', async () => {
        const { run, scale } = setup({
            projectSettings: { maxReplicasPerService: 3 },
        })

        await run(3)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 3)
    })
})
