import { Cause, Effect, Exit, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { SwarmFleet } from './swarm-fleet'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const service = {
    ID: 'service-1',
    Version: { Index: 1 },
    CreatedAt: '2026-01-01T00:00:00.000Z',
    UpdatedAt: '2026-01-01T00:00:00.000Z',
    Spec: {
        Name: 'api',
        Labels: {},
        TaskTemplate: {},
        Mode: { Replicated: { Replicas: 1 } },
    },
}

const runningTask = {
    ID: 'task-1',
    ServiceID: 'service-1',
    NodeID: 'node-1',
    Slot: 1,
    DesiredState: 'running',
    Status: { State: 'running', Timestamp: '2026-01-01T00:00:00.000Z' },
}

function makeFleet(overrides: {
    listAllTasks?: ReturnType<typeof vi.fn>
    info?: () => Effect.Effect<
        { LocalNodeState: string; ControlAvailable: boolean },
        unknown
    >
}) {
    const docker = {
        swarmCluster: {
            info:
                overrides.info ??
                vi.fn(() =>
                    Effect.succeed({
                        LocalNodeState: 'active',
                        ControlAvailable: true,
                    })
                ),
        },
        swarmServices: {
            list: vi.fn(() => Effect.succeed([service])),
            listAllTasks:
                overrides.listAllTasks ?? vi.fn(() => Effect.succeed([])),
        },
    }
    return {
        docker,
        fleet: new SwarmFleet.live(),
        run: <A, E>(effect: Effect.Effect<A, E, DockerEngine>) =>
            run(
                effect.pipe(
                    Effect.provideService(DockerEngine, docker as never)
                )
            ),
    }
}

describe('SwarmFleet.listServices', () => {
    it('reports running task counts', async () => {
        const { fleet, run: exec } = makeFleet({
            listAllTasks: vi.fn(() => Effect.succeed([runningTask])),
        })

        const [view] = await exec(fleet.listServices())

        expect(view).toMatchObject({
            id: 'service-1',
            name: 'api',
            desiredTasks: 1,
            runningTasks: 1,
        })
    })

    it('propagates a task-list failure instead of reporting zero running tasks (CLUSTER-013)', async () => {
        const failure = new Error('This node is not a swarm manager')
        const { fleet, run: exec } = makeFleet({
            listAllTasks: vi.fn(() => Effect.fail(failure)),
        })

        await expect(exec(fleet.listServices())).rejects.toBe(failure)
    })
})

describe('SwarmFleet outside a swarm', () => {
    const inactive = vi.fn(() =>
        Effect.succeed({ LocalNodeState: 'inactive', ControlAvailable: false })
    )

    it('reports an empty service list at INFO instead of failing on a compose engine', async () => {
        const { docker, fleet, run: exec } = makeFleet({ info: inactive })
        const levels: string[] = []
        const logger = Logger.make(({ logLevel }) => {
            levels.push(logLevel.toUpperCase())
        })

        const services = await exec(
            fleet.listServices().pipe(Effect.provide(Logger.layer([logger])))
        )

        expect(services).toEqual([])
        expect(levels).toContain('INFO')
        expect(levels).not.toContain('ERROR')
        // The engine was asked ONCE; the service list was never attempted.
        expect(inactive).toHaveBeenCalledTimes(1)
        expect(docker.swarmServices.list).not.toHaveBeenCalled()
    })

    it('reports an empty task list at INFO on a swarm worker (control unavailable)', async () => {
        const info = vi.fn(() =>
            Effect.succeed({
                LocalNodeState: 'active',
                ControlAvailable: false,
            })
        )
        const { docker, fleet, run: exec } = makeFleet({ info })

        await expect(exec(fleet.listTasks())).resolves.toEqual([])
        expect(docker.swarmServices.listAllTasks).not.toHaveBeenCalled()
    })

    it('propagates a real engine failure instead of hiding it as an empty fleet', async () => {
        const failure = new Error('connect ENOENT /var/run/docker.sock')
        const { fleet, run: exec } = makeFleet({
            info: vi.fn(() => Effect.fail(failure)),
        })

        await expect(exec(fleet.listServices())).rejects.toBe(failure)
    })
})
