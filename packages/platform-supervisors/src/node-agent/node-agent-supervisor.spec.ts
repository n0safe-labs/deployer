import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerNotFound, type DockerEngineShape } from '@deployer/docker'

import { SupervisedResourceUnavailable } from '../errors'

import { makeNodeAgentSwarmSupervisor } from './node-agent-supervisor'

const SERVICE = 'deployer-node-agent-swarm'
const HOST_CONTAINER = 'deployer-node-agent'

type TaskState = 'running' | 'pending'

type Fakes = {
    /** The host container still on the node; `managed: false` is one the platform did not start. */
    host?: { running: boolean; managed?: boolean } | null
    task?: TaskState | 'missing'
}

/**
 * A fake engine that RECORDS what happened, in order.
 *
 * The order IS the behaviour here (the service before the predecessor, and the predecessor's deletion only after a
 * running task), so a mocked call count would not be able to fail the assertion that matters.
 */
function setup(fakes: Fakes = {}) {
    const events: string[] = []
    const host = fakes.host ?? null
    const taskState = fakes.task ?? 'running'

    const engine = {
        swarmCluster: {
            isActive: () => Effect.succeed(true),
            info: () => Effect.succeed({ NodeID: 'self' }),
        },
        containers: {
            inspect: (name: string) => {
                events.push(`inspect:${name}`)
                if (host === null) {
                    return Effect.fail(new DockerNotFound({ resource: name }))
                }
                return Effect.succeed({
                    Config: {
                        Labels:
                            host.managed === false
                                ? {}
                                : { 'deployer.platform.role': 'node-agent' },
                    },
                    State: { Running: host.running },
                })
            },
            stop: (name: string) =>
                Effect.sync(() => {
                    events.push(`stop:${name}`)
                }),
            start: (name: string) =>
                Effect.sync(() => {
                    events.push(`start:${name}`)
                }),
            removeIfExists: (name: string) =>
                Effect.sync(() => {
                    events.push(`remove:${name}`)
                }),
        },
        swarmServices: {
            reconcile: (spec: { name: string }) =>
                Effect.sync(() => {
                    events.push(`reconcile:${spec.name}`)
                }),
            inspect: (name: string) =>
                Effect.succeed({ ID: 'svc', Spec: { Name: name } }),
            listTasks: () =>
                Effect.sync(() => {
                    events.push('listTasks')
                    return taskState === 'missing'
                        ? []
                        : [{ NodeID: 'self', Status: { State: taskState } }]
                }),
        },
    } as unknown as DockerEngineShape

    const agent = makeNodeAgentSwarmSupervisor({
        engine,
        config: {
            serviceName: () => SERVICE,
            image: () => 'agent:t',
            runtimeOverride: () => undefined,
            // No budget: the ordering spec must not wait real seconds for a task that will not come up.
            taskHealthWaitMs: () => 0,
        },
        logger: { log: vi.fn(), warn: vi.fn() },
    })

    return { agent, events }
}

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect)

describe('node agent (swarm) — convergence order', () => {
    it('schedules the service, stops the predecessor, and removes it only once this node runs a task', async () => {
        const { agent, events } = setup({ host: { running: true } })

        await run(agent.spec.converge)

        expect(events).toEqual([
            `reconcile:${SERVICE}`,
            `inspect:${HOST_CONTAINER}`,
            `stop:${HOST_CONTAINER}`,
            'listTasks',
            `remove:${HOST_CONTAINER}`,
        ])
    })

    it('keeps the predecessor and gives the node its agent back when the task never runs', async () => {
        const { agent, events } = setup({
            host: { running: true },
            task: 'pending',
        })

        const outcome = await run(Effect.flip(agent.spec.converge))

        expect(outcome).toBeInstanceOf(SupervisedResourceUnavailable)
        expect(events).toEqual([
            `reconcile:${SERVICE}`,
            `inspect:${HOST_CONTAINER}`,
            `stop:${HOST_CONTAINER}`,
            'listTasks',
            `start:${HOST_CONTAINER}`,
        ])
    })

    it('never touches a container the platform did not start', async () => {
        const { agent, events } = setup({
            host: { running: true, managed: false },
        })

        await run(agent.spec.converge)

        expect(events).toEqual([
            `reconcile:${SERVICE}`,
            `inspect:${HOST_CONTAINER}`,
            'listTasks',
        ])
    })

    it('has nothing to stop, start or remove when the host container is already gone', async () => {
        const { agent, events } = setup({ host: null })

        await run(agent.spec.converge)

        expect(events).toEqual([
            `reconcile:${SERVICE}`,
            `inspect:${HOST_CONTAINER}`,
            'listTasks',
        ])
    })
})
