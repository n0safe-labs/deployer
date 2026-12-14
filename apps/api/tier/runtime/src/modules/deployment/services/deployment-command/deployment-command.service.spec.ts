import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { RegistryCredentials } from '../../../runners/registry-credentials.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import { DeploymentCommand } from './deployment-command.service'

import type { DeploymentCommandInput } from './deployment-command.service'

function fakeDocker(options: { readonly wait: Effect.Effect<number> }) {
    const containers = {
        create: vi.fn((_options: Record<string, unknown>) =>
            Effect.succeed({ id: 'cmd-1' })
        ),
        start: vi.fn((_id: string) => Effect.void),
        wait: vi.fn((_id: string) => options.wait),
        kill: vi.fn((_id: string) => Effect.void),
        remove: vi.fn((_id: string) => Effect.void),
    }
    const logs = {
        read: vi.fn((_id: string) => Effect.succeed('migrated\n')),
    }
    return { containers, logs, engine: { containers, logs } }
}

function run(
    docker: ReturnType<typeof fakeDocker>,
    command: DeploymentCommandInput
): Promise<unknown> {
    return Effect.runPromise(
        new DeploymentCommand.live().run(command).pipe(
            Effect.provideService(DockerEngine, docker.engine as never),
            Effect.provideService(RegistryCredentials, {
                authForImage: () => Effect.succeed(null),
            } as never),
            Effect.provideService(RunnerEnvPort, { get: () => '' } as never)
        ) as Effect.Effect<never>
    )
}

const input = (
    overrides: Partial<DeploymentCommandInput> = {}
): DeploymentCommandInput => ({
    deploymentId: 'deployment-1',
    phase: 'pre_deploy',
    image: 'ghcr.io/acme/app:v2',
    command: 'bun run migrate',
    timeoutMs: 60_000,
    ...overrides,
})

describe('DeploymentCommand (DEPLOY-054)', () => {
    it('runs the command in a one-shot container off the deployment image and removes it', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })

        const result = await run(
            docker,
            input({
                environmentVariables: { DATABASE_URL: 'postgres://db' },
            })
        )

        expect(docker.containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Image: 'ghcr.io/acme/app:v2',
                Cmd: ['/bin/sh', '-lc', 'bun run migrate'],
                Env: ['DATABASE_URL=postgres://db'],
                // The workload's network, so the migration reaches the same database: unset here
                // means the platform overlay, exactly like the docker runner's default.
                HostConfig: {
                    NetworkMode: 'deployer-platform-overlay',
                    AutoRemove: false,
                },
            })
        )
        expect(docker.containers.remove).toHaveBeenCalledWith('cmd-1')
        expect(result).toEqual({
            exitCode: 0,
            timedOut: false,
            logs: 'migrated\n',
            durationMs: expect.any(Number),
        })
    })

    it('is not labelled as a managed workload, so no sweep adopts or reaps it', async () => {
        const docker = fakeDocker({ wait: Effect.succeed(0) })

        await run(docker, input())

        const createInput = docker.containers.create.mock.calls[0]?.[0]
        expect(createInput?.Labels).toEqual({
            'deployer.command': 'pre_deploy',
            'deployer.deployment_id': 'deployment-1',
        })
    })

    it('kills a command that outlives its timeout and still reports it', async () => {
        const docker = fakeDocker({ wait: Effect.never })

        const result = await run(docker, input({ timeoutMs: 20 }))

        expect(docker.containers.kill).toHaveBeenCalledWith('cmd-1')
        expect(docker.containers.remove).toHaveBeenCalledWith('cmd-1')
        expect(result).toMatchObject({ exitCode: -1, timedOut: true })
    })
})
