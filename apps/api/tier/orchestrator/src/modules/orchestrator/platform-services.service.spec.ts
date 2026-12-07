import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { DockerError } from '@deployer/docker'
import type {
    NodeLogDoor,
    NodeLogEvent,
    NodeLogRequest,
    NodeLogRoster,
} from '@deployer/mesh-client'
import { SWARM_NODE_ID_LABEL } from '@deployer/mesh-client'
import type { OrchestratorPlatformLogEvent } from '@deployer/orchestrator-contracts'
import { EnvService } from '@deployer/shared/config/env/env.module'

import {
    PlatformServicesService,
    swarmLogTargets,
} from './platform-services.service'

const env = {
    get: (key: string) => (key === 'DEPLOYER_PREFIX' ? '' : 3005),
} as unknown as EnvService

const task = (
    id: string,
    nodeId: string,
    containerId?: string
): Record<string, unknown> => ({
    ID: id,
    ServiceID: 'svc1',
    NodeID: nodeId,
    DesiredState: 'running',
    Status: {
        State: 'running',
        ...(containerId === undefined
            ? {}
            : { ContainerStatus: { ContainerID: containerId } }),
    },
})

const swarmService = {
    ID: 'svc1',
    Version: { Index: 1 },
    Spec: { Name: 'svc-bff' },
}

const node = (id: string, hostname: string) => ({
    ID: id,
    Description: { Hostname: hostname },
})

type EngineOptions = {
    readonly services?: readonly unknown[]
    readonly tasks?: readonly unknown[]
    readonly swarmNodes?: readonly unknown[]
    readonly containers?: readonly unknown[]
    readonly logsText?: string
    readonly logsStream?: readonly string[]
    readonly failSwarm?: boolean
}

const engine = (options: EngineOptions = {}) => {
    const containers = {
        list: vi.fn(() => Effect.succeed([...(options.containers ?? [])])),
        inspect: vi.fn(() => Effect.succeed({})),
        restart: vi.fn(() => Effect.void),
    }
    const docker = {
        containers,
        logs: {
            read: vi.fn(() => Effect.succeed(options.logsText ?? '')),
            stream: vi.fn(() => Stream.fromIterable(options.logsStream ?? [])),
        },
        swarmServices: {
            list: vi.fn(() =>
                options.failSwarm === true
                    ? Effect.fail(new Error('not a swarm'))
                    : Effect.succeed([...(options.services ?? [])])
            ),
            listAllTasks: vi.fn(() =>
                Effect.succeed([...(options.tasks ?? [])])
            ),
            update: vi.fn(() => Effect.void),
        },
        swarmNodes: {
            list: vi.fn(() => Effect.succeed([...(options.swarmNodes ?? [])])),
        },
    }
    return docker as unknown as DockerEngineShape & {
        readonly containers: typeof containers
    }
}

const roster = (
    self: [swarmNodeId: string, agentId: string],
    agents: readonly [swarmNodeId: string, agentId: string][] = []
): NodeLogRoster => ({
    self: {
        nodeId: self[1],
        labels: { [SWARM_NODE_ID_LABEL]: self[0] },
    },
    agents: agents.map(([swarmNodeId, agentId]) => ({
        nodeId: agentId,
        labels: { [SWARM_NODE_ID_LABEL]: swarmNodeId },
    })),
})

async function* eventsOf(
    ...values: readonly NodeLogEvent[]
): AsyncGenerator<NodeLogEvent> {
    await Promise.resolve()
    for (const value of values) yield value
}

const line = (
    line: string,
    container = 'c',
    stream: 'stdout' | 'stderr' = 'stdout'
) => ({ type: 'line', container, stream, line }) as const

const door = (
    view: NodeLogRoster,
    streams: Readonly<Record<string, () => AsyncGenerator<NodeLogEvent>>>,
    overrides: {
        readonly roster?: () => Promise<NodeLogRoster>
        readonly stream?: (
            input: NodeLogRequest
        ) => Promise<AsyncIterable<NodeLogEvent>>
    } = {}
): NodeLogDoor => ({
    roster: vi.fn(
        overrides.roster ??
            (async () => {
                await Promise.resolve()
                return view
            })
    ),
    stream: vi.fn(
        overrides.stream ??
            (async (input) => {
                await Promise.resolve()
                const make = streams[input.node]
                if (make === undefined) {
                    return eventsOf({
                        type: 'ended',
                        reason: 'no stream in the fixture',
                    })
                }
                return make()
            })
    ),
})

const collect = (
    stream: Stream.Stream<OrchestratorPlatformLogEvent, DockerError>
) =>
    Effect.runPromise(Stream.runCollect(stream).pipe(Effect.orDie)).then(
        (chunk) => [...chunk]
    )

const service = (
    docker: DockerEngineShape,
    doorValue: NodeLogDoor | null,
    openTimeoutMs = 2_000
) =>
    new PlatformServicesService.live(env, docker, doorValue, {
        openTimeoutMs,
    })

describe('swarmLogTargets', () => {
    it('maps tasks to their node agent and deduplicates node/container pairs', () => {
        const agents = new Map([['swarm-1', { nodeId: 'agent-1', labels: {} }]])
        const hostnames = new Map([['swarm-1', 'node-one']])

        expect(
            swarmLogTargets(
                [
                    task('t1', 'swarm-1', 'c1'),
                    task('t2', 'swarm-1', 'c1'),
                    task('t3', 'swarm-2', undefined),
                ] as never,
                agents,
                hostnames
            )
        ).toEqual([
            {
                nodeId: 'swarm-1',
                agent: agents.get('swarm-1'),
                container: 'c1',
                display: 'node-one',
            },
            {
                nodeId: 'swarm-2',
                agent: undefined,
                container: undefined,
                display: 'swarm-2',
            },
        ])
    })
})

describe('PlatformServicesService.logs', () => {
    it('multiplexes one stream per Swarm task and tags lines by node', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1'), task('t2', 'swarm-2', 'c2')],
            swarmNodes: [
                node('swarm-1', 'node-one'),
                node('swarm-2', 'node-two'),
            ],
        })
        const view = roster(['swarm-1', 'agent-1'], [['swarm-2', 'agent-2']])
        const agentDoor = door(view, {
            'agent-1': () => eventsOf(line('from a', 'c1'), { type: 'ended' }),
            'agent-2': () => eventsOf(line('from b', 'c2'), { type: 'ended' }),
        })

        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events).toEqual([
            {
                type: 'line',
                service: 'bff',
                line: 'from a',
                stream: 'stdout',
                node: 'node-one',
            },
            {
                type: 'line',
                service: 'bff',
                line: 'from b',
                stream: 'stdout',
                node: 'node-two',
            },
            { type: 'ended', service: 'bff' },
        ])
        expect(agentDoor.stream).toHaveBeenCalledWith({
            node: 'agent-1',
            container: 'c1',
            service: 'svc-bff',
            tail: 10,
            follow: false,
        })
        expect(agentDoor.stream).toHaveBeenCalledWith({
            node: 'agent-2',
            container: 'c2',
            service: 'svc-bff',
            tail: 10,
            follow: false,
        })
        expect(docker.containers.list).not.toHaveBeenCalled()
    })

    it('does not tag a single-node stream', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1')],
            swarmNodes: [node('swarm-1', 'node-one')],
        })
        const agentDoor = door(roster(['swarm-1', 'agent-1']), {
            'agent-1': () => eventsOf(line('only'), { type: 'ended' }),
        })

        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events).toEqual([
            {
                type: 'line',
                service: 'bff',
                line: 'only',
                stream: 'stdout',
            },
            { type: 'ended', service: 'bff' },
        ])
    })

    it('ends with a reason when a task node has no agent, without failing the others', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1'), task('t2', 'swarm-2', 'c2')],
            swarmNodes: [
                node('swarm-1', 'node-one'),
                node('swarm-2', 'node-two'),
            ],
        })
        const agentDoor = door(roster(['swarm-1', 'agent-1']), {
            'agent-1': () => eventsOf(line('from a'), { type: 'ended' }),
        })

        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events).toHaveLength(2)
        expect(events[0]).toMatchObject({ type: 'line', node: 'node-one' })
        expect(events[1]).toMatchObject({ type: 'ended', service: 'bff' })
        expect(events[1]?.type === 'ended' ? events[1].reason : '').toContain(
            'node-two'
        )
    })

    it('bounds a dead node and reports it instead of blocking', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1'), task('t2', 'swarm-2', 'c2')],
            swarmNodes: [
                node('swarm-1', 'node-one'),
                node('swarm-2', 'node-two'),
            ],
        })
        const agentDoor = door(
            roster(['swarm-1', 'agent-1'], [['swarm-2', 'agent-2']]),
            {},
            {
                stream: async (input) =>
                    input.node === 'agent-2'
                        ? new Promise<AsyncIterable<NodeLogEvent>>(
                              () => undefined
                          )
                        : eventsOf(line('from a'), { type: 'ended' }),
            }
        )

        const startedAt = Date.now()
        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor, 10).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )
        const elapsed = Date.now() - startedAt

        expect(elapsed).toBeLessThan(1_000)
        expect(events.some((event) => event.type === 'line')).toBe(true)
        const ended = events.at(-1)
        expect(ended).toMatchObject({ type: 'ended', service: 'bff' })
        expect(ended?.type === 'ended' ? ended.reason : '').toContain(
            'node-two'
        )
    })

    it('falls back to this node when every mapped agent fails', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1')],
            swarmNodes: [node('swarm-1', 'node-one')],
            containers: [
                {
                    Id: 'c1',
                    Names: ['/svc-bff.1.abc'],
                    Image: 'bff:dev',
                    State: 'running',
                    Status: 'Up 1 minute',
                    Labels: {
                        'com.docker.swarm.service.name': 'svc-bff',
                    },
                    Ports: [],
                },
            ],
            logsText: 'fallback',
        })
        const agentDoor = door(
            roster(['swarm-1', 'agent-1']),
            {},
            {
                stream: () => Promise.reject(new Error('agent died')),
            }
        )

        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events[0]).toMatchObject({
            type: 'line',
            service: 'bff',
            line: 'fallback',
        })
        const ended = events.at(-1)
        expect(ended).toMatchObject({ type: 'ended', service: 'bff' })
        expect(ended?.type === 'ended' ? ended.reason : '').toContain(
            'agent died'
        )
    })

    it('falls back to this node when the engine is not a swarm', async () => {
        const docker = engine({
            failSwarm: true,
            containers: [
                {
                    Id: 'c1',
                    Names: ['/svc-bff.1.abc'],
                    Image: 'bff:dev',
                    State: 'running',
                    Status: 'Up 1 minute',
                    Labels: {
                        'com.docker.swarm.service.name': 'svc-bff',
                    },
                    Ports: [],
                },
            ],
            logsText: 'one\n[stderr] two',
        })

        const events = await collect(
            await Effect.runPromise(
                service(docker, null).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events).toEqual([
            {
                type: 'line',
                service: 'bff',
                line: 'one',
                stream: 'stdout',
            },
            {
                type: 'line',
                service: 'bff',
                line: 'two',
                stream: 'stderr',
            },
            { type: 'ended', service: 'bff' },
        ])
    })

    it('falls back to this node when no agent answers the roster', async () => {
        const docker = engine({
            services: [swarmService],
            tasks: [task('t1', 'swarm-1', 'c1')],
            containers: [
                {
                    Id: 'c1',
                    Names: ['/svc-bff.1.abc'],
                    Image: 'bff:dev',
                    State: 'running',
                    Status: 'Up 1 minute',
                    Labels: {
                        'com.docker.swarm.service.name': 'svc-bff',
                    },
                    Ports: [],
                },
            ],
            logsText: 'local',
        })
        const agentDoor = door(
            roster(['swarm-1', 'agent-1']),
            {},
            {
                roster: () => Promise.reject(new Error('no agent')),
            }
        )

        const events = await collect(
            await Effect.runPromise(
                service(docker, agentDoor).logs({
                    service: 'bff',
                    tail: 10,
                    follow: false,
                })
            )
        )

        expect(events).toEqual([
            {
                type: 'line',
                service: 'bff',
                line: 'local',
                stream: 'stdout',
            },
            { type: 'ended', service: 'bff' },
        ])
    })
})
