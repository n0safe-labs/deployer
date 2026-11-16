import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../deployment.ports'

import { DeploymentService } from './deployment.service'
import {
    DeploymentScaleService,
    resolveSwarmServiceName,
} from './deployment-scale.service'

const latest = {
    id: 'dep-1',
    containerName: 'deployer-p-s',
    metadata: { swarmIdentity: { serviceName: 'deployer-p-s' } },
}

function setup(overrides?: {
    latest?: unknown
    scale?: ReturnType<typeof vi.fn>
}) {
    const assertServiceWriteAccess = vi.fn(() => Promise.resolve())
    const repository = {
        findLatestSuccessfulDeployment: vi.fn(() =>
            Promise.resolve(overrides?.latest === undefined ? latest : overrides.latest)
        ),
    }
    const scale = overrides?.scale ?? vi.fn(() => Effect.void)
    const runningTask = { Status: { State: 'running' } }
    const docker = {
        swarmServices: {
            scale,
            inspect: vi.fn(() => Effect.succeed({ ID: 'svc-1' })),
            listTasks: vi.fn(() =>
                Effect.succeed([runningTask, runningTask])
            ),
        },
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
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return { run, scale, assertServiceWriteAccess }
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
})
