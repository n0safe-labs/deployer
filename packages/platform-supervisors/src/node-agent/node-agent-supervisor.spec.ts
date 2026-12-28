import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DockerNotFound,
    DockerUnavailable,
    type DockerEngineShape,
} from '@deployer/docker'

import { SupervisedResourceUnavailable } from '../errors'

import { makeNodeAgentSwarmSupervisor } from './node-agent-supervisor'

const SERVICE = 'deployer-node-agent-swarm'
const HOST_CONTAINER = 'deployer-node-agent'

type TaskState = 'running' | 'pending'

type Fakes = {
    /** The host container still on the node; `managed: false` is one the platform did not start. */
    host?: { running: boolean; managed?: boolean } | null
    task?: TaskState | 'missing'
    inspectError?: unknown
    listTasksError?: unknown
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
                fakes.inspectError !== undefined
                    ? Effect.fail(fakes.inspectError)
                    : Effect.succeed({ ID: 'svc', Spec: { Name: name } }),
            listTasks: () =>
                fakes.listTasksError !== undefined
                    ? Effect.fail(fakes.listTasksError)
                    : Effect.sync(() => {
                          events.push('listTasks')
                          return taskState === 'missing'
                              ? []
                              : [
                                    {
                                        NodeID: 'self',
                                        Status: { State: taskState },
                                    },
                                ]
                      }),
        },
    } as unknown as DockerEngineShape

    const logger = { log: vi.fn(), warn: vi.fn() }
    const agent = makeNodeAgentSwarmSupervisor({
        engine,
        config: {
            serviceName: () => SERVICE,
            image: () => 'agent:t',
            runtimeOverride: () => undefined,
            // No budget: the ordering spec must not wait real seconds for a task that will not come up.
            taskHealthWaitMs: () => 0,
        },
        logger,
    })

    return { agent, events, logger }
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

    it('propagates a non-not-found engine failure instead of treating the task as missing', async () => {
        vi.useFakeTimers()
        try {
            const failure = new DockerUnavailable({
                reason: 'Failed to list tasks: postgres://u:supersecret@host/db password=hunter2',
            })
            const { agent } = setup({ listTasksError: failure })
            const done = run(agent.spec.converge).catch(
                (error: unknown) => error
            )
            await vi.advanceTimersByTimeAsync(120_000)
            const error = await done
            expect(error).toBeInstanceOf(DockerUnavailable)
        } finally {
            vi.useRealTimers()
        }
    })
})

describe('node agent (swarm) — probe', () => {
    it('reports an engine failure as a probe failure, not missing, and warns once with a sanitized cause', async () => {
        const failure = new DockerUnavailable({
            reason: 'Failed to list tasks: postgres://u:supersecret@host/db password=hunter2',
        })
        const { agent, logger } = setup({ listTasksError: failure })

        const first = await run(agent.spec.probe)
        const second = await run(agent.spec.probe)

        expect(first.healthy).toBe(false)
        expect(first.detail).toContain('mesh agent task probe failed:')
        expect(first.detail).not.toContain('missing')
        expect(first.detail).not.toContain('supersecret')
        expect(first.detail).not.toContain('hunter2')
        expect(second.healthy).toBe(false)
        expect(logger.warn).toHaveBeenCalledTimes(1)
        const warning = String(logger.warn.mock.calls[0]?.[0])
        expect(warning).toContain('mesh agent task probe failed:')
        expect(warning).not.toContain('supersecret')
        expect(warning).not.toContain('hunter2')
    })

    it('treats DockerNotFound when listing tasks as a missing task', async () => {
        const { agent } = setup({
            listTasksError: new DockerNotFound({ resource: 'tasks' }),
        })
        const probe = await run(agent.spec.probe)
        expect(probe.healthy).toBe(false)
        expect(probe.detail).toBe('mesh agent task on this node is missing')
        expect(probe.detail).not.toContain('probe failed')
    })
})
