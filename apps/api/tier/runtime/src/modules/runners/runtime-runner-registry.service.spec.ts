import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { SwarmCluster } from '@deployer/swarm'

import { RuntimeInvalid } from '../../core/runtime.errors'

import { ComposeRuntimeRunner } from './compose/compose-runtime-runner.service'
import { DockerRuntimeRunner } from './docker/docker-runtime-runner.service'
import { KubernetesRuntimeRunner } from './kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service'
import { NomadRuntimeRunner } from './nomad/nomad-runtime-runner/nomad-runtime-runner.service'
import { RuntimeRunnerRegistry } from './runtime-runner-registry.service'
import { SwarmRuntimeRunner } from './swarm/swarm-runtime-runner.service'
import { provideTo, run } from './testing'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from './runtime-runner.interface'

const input = {
    deployment: {
        deploymentId: 'deployment-1',
        serviceId: 'service-1234567890',
        deploymentContainerName: null,
        deploymentContainerImage: 'ghcr.io/repo/image:latest',
        healthCheckUrl: null,
    },
    artifact: {
        containerImage: null,
        containerName: null,
        artifactDigest: null,
        artifactSizeBytes: null,
        buildLogsUrl: null,
    },
    healthGateConfig: { maxRetries: 1, retryIntervalMs: 100 },
} satisfies RuntimeExecutionInput

function fakeRunner(runnerType: DeploymentRuntimeRunner['runnerType']) {
    const executeRuntime = vi.fn(() =>
        Effect.succeed({ containerId: runnerType } as RuntimeExecutionResult)
    )
    return {
        runner: {
            runnerType,
            executeRuntime,
        } satisfies DeploymentRuntimeRunner,
        executeRuntime,
    }
}

/** Defaults apply only when the deployment did not choose: the engine decides. */
function registryWith(swarmActive: boolean) {
    const docker = fakeRunner('docker')
    const swarm = fakeRunner('swarm')
    const compose = fakeRunner('docker_compose')
    const kubernetes = fakeRunner('kubernetes')
    const nomad = fakeRunner('nomad')
    const cluster = {
        assertClusterReady: vi.fn(() =>
            swarmActive ? Effect.void : Effect.fail(new Error('swarm inactive'))
        ),
    }
    const registry = provideTo(new RuntimeRunnerRegistry.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DockerRuntimeRunner, docker.runner as never),
            Effect.provideService(SwarmRuntimeRunner, swarm.runner as never),
            Effect.provideService(
                ComposeRuntimeRunner,
                compose.runner as never
            ),
            Effect.provideService(
                KubernetesRuntimeRunner,
                kubernetes.runner as never
            ),
            Effect.provideService(NomadRuntimeRunner, nomad.runner as never),
            Effect.provideService(DockerEngine, {} as never),
            Effect.provideService(SwarmCluster, cluster as never)
        )
    )
    return { registry, docker, swarm, compose, kubernetes, nomad, cluster }
}

describe('RuntimeRunnerRegistry', () => {
    it('defaults to the swarm runner when the engine is an active swarm member', async () => {
        const { registry, swarm, docker } = registryWith(true)

        expect((await run(registry.execute(null, input))).containerId).toBe(
            'swarm'
        )
        expect(
            (await run(registry.execute(undefined, input))).containerId
        ).toBe('swarm')
        expect(swarm.executeRuntime).toHaveBeenCalledTimes(2)
        expect(docker.executeRuntime).not.toHaveBeenCalled()
    })

    it('defaults to the docker runner when there is no swarm', async () => {
        const { registry, docker } = registryWith(false)

        expect((await run(registry.execute(null, input))).containerId).toBe(
            'docker'
        )
        expect(docker.executeRuntime).toHaveBeenCalledOnce()
    })

    it('an explicit non-default kind always wins over the default', async () => {
        const { registry, compose } = registryWith(true)

        expect(
            (await run(registry.execute('docker_compose', input))).containerId
        ).toBe('docker_compose')
        expect(compose.executeRuntime).toHaveBeenCalledOnce()
    })

    it("treats the plan's 'docker' placeholder as the platform default (swarm when active)", async () => {
        const { registry } = registryWith(true)

        // The plan/worker still spell the unset case as 'docker'; on a swarm cluster
        // that must not silently run a single container.
        expect((await run(registry.execute('docker', input))).containerId).toBe(
            'swarm'
        )
    })

    it('matches the kind case-insensitively', async () => {
        const { registry } = registryWith(false)

        expect((await run(registry.execute('SWARM', input))).containerId).toBe(
            'swarm'
        )
    })

    it('sends image-based kinds through the docker runner', async () => {
        const { registry, docker } = registryWith(false)

        await run(registry.execute('nixpacks', input))

        expect(docker.executeRuntime).toHaveBeenCalledWith(
            expect.objectContaining({
                deployment: expect.objectContaining({ cpuShares: 1 }),
            })
        )
    })

    it('runs the compose runner for docker_compose', async () => {
        const { registry, compose } = registryWith(false)

        expect(
            (await run(registry.execute('docker_compose', input))).containerId
        ).toBe('docker_compose')
        expect(compose.executeRuntime).toHaveBeenCalledOnce()
    })

    it('runs the Kubernetes runner only when kubernetes is explicit', async () => {
        const { registry, kubernetes, swarm, docker } = registryWith(true)

        expect(
            (await run(registry.execute('kubernetes', input))).containerId
        ).toBe('kubernetes')
        expect(kubernetes.executeRuntime).toHaveBeenCalledOnce()
        expect(swarm.executeRuntime).not.toHaveBeenCalled()
        expect(docker.executeRuntime).not.toHaveBeenCalled()

        // The platform default stays swarm/docker: kubernetes is never implied.
        expect((await run(registry.execute(null, input))).containerId).toBe(
            'swarm'
        )
        expect(kubernetes.executeRuntime).toHaveBeenCalledOnce()
    })

    it('runs the Nomad runner only when nomad is explicit', async () => {
        const { registry, nomad, docker } = registryWith(false)

        expect((await run(registry.execute('nomad', input))).containerId).toBe(
            'nomad'
        )
        expect(nomad.executeRuntime).toHaveBeenCalledOnce()
        expect(docker.executeRuntime).not.toHaveBeenCalled()

        expect((await run(registry.execute(null, input))).containerId).toBe(
            'docker'
        )
        expect(nomad.executeRuntime).toHaveBeenCalledOnce()
    })

    it('fails with RuntimeInvalid for a kind no runner implements', async () => {
        const { registry } = registryWith(false)

        await expect(
            run(registry.execute('worker-runtime', input))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })
})
