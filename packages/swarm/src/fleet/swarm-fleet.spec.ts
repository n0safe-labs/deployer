import { Cause, Effect, Exit } from 'effect'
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

function makeFleet(overrides: { listAllTasks?: ReturnType<typeof vi.fn> }) {
    const docker = {
        swarmServices: {
            list: vi.fn(() => Effect.succeed([service])),
            listAllTasks: overrides.listAllTasks,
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
