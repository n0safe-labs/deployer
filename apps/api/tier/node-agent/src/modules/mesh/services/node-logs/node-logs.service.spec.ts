import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { NodeLogEvent } from '@deployer/node-agent-contracts'

import {
    DockerEngine,
    type ContainerLogOptions,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../../network/doors/docker-engine/docker-engine'
import { MeshNoNode } from '../../mesh.errors'

import {
    AgentLinkFactory,
    agentLinkFactoryOver,
} from '../agent-link-factory.service'
import { NodeAgents, type NodeAgentsShape } from '../node-agents/node-agents.service'
import { NodeIdentity } from '../node-identity.service'
import {
    containerMatchesName,
    containerMatchesService,
    NodeLogs,
    selectContainer,
} from './node-logs.service'
import { RelaySettings } from '../relay-settings.service'

import type { LogFrame } from '../../../../network/doors/log-frames/log-frames'
import type { ClientContext, ClientLink } from '@orpc/client'

const container = (
    overrides: Partial<ContainerLogSummary> = {}
): ContainerLogSummary => ({
    id: 'c1',
    names: ['svc-bff.1.abc'],
    labels: { 'com.docker.swarm.service.name': 'svc-bff' },
    running: true,
    ...overrides,
})

async function* framesOf(
    ...values: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    await Promise.resolve()
    for (const value of values) yield value
}

async function* eventsOf(
    ...values: readonly NodeLogEvent[]
): AsyncGenerator<NodeLogEvent> {
    await Promise.resolve()
    for (const value of values) yield value
}

const collect = async (iterable: AsyncIterable<NodeLogEvent>) => {
    const events: NodeLogEvent[] = []
    for await (const event of iterable) events.push(event)
    return events
}

const engine = (options: {
    readonly containers?: readonly ContainerLogSummary[]
    readonly frames?: AsyncIterable<LogFrame>
    readonly logCalls?: { id: string; options: ContainerLogOptions }[]
    readonly listContainers?: () => never
}): DockerEngineShape => ({
    inspectContainer: () => Effect.succeed(null),
    containerStats: () => Effect.succeed({}),
    listContainers: options.listContainers
        ? () => Effect.sync(options.listContainers as () => never)
        : () => Effect.succeed([...(options.containers ?? [])]),
    containerLogs: (id, logOptions) => {
        options.logCalls?.push({ id, options: logOptions ?? {} })
        return Effect.succeed(options.frames ?? framesOf())
    },
    execInContainer: () =>
        Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
    swarmNodeId: () => Effect.succeed(null),
    listNetworks: () => Effect.succeed([]),
    listServices: () => Effect.succeed([]),
    listTasks: () => Effect.succeed([]),
    createContainer: () => Effect.succeed(''),
    startContainer: () => Effect.void,
    removeContainer: () => Effect.void,
    imageExists: () => Effect.succeed(false),
    pullImage: () => Effect.void,
    networkExists: () => Effect.succeed(false),
    findPortHolder: () => Effect.succeed(null),
})

const agent = (nodeId: string) => ({
    nodeId,
    address: `ws://${nodeId}`,
    overlay: null,
    labels: {},
    signingKey: '',
    freshLinks: [],
})

const run = <A, E>(
    effect: Effect.Effect<
        A,
        E,
        | DockerEngine
        | NodeIdentity
        | NodeAgents
        | AgentLinkFactory
        | RelaySettings
    >,
    input: {
        readonly docker: DockerEngineShape
        readonly agents?: NodeAgentsShape
        readonly self?: string
    }
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(DockerEngine, input.docker),
            Effect.provideService(NodeIdentity, {
                nodeId: input.self ?? 'node-a',
            }),
            Effect.provideService(
                NodeAgents,
                input.agents ?? new NodeAgents.live()
            ),
            Effect.provideService(
                AgentLinkFactory,
                agentLinkFactoryOver(() => ({
                    link: { call: () => Promise.reject(new Error('unused')) },
                    close: () => Promise.resolve(),
                    healthy: () => true,
                }))
            ),
            Effect.provideService(RelaySettings, new RelaySettings.live())
        )
    )

const service = new NodeLogs.live()

describe('container selectors', () => {
    it('matches the Swarm label, the compose label, and a task name', () => {
        expect(containerMatchesService(container(), 'svc-bff')).toBe(true)
        expect(
            containerMatchesService(
                container({
                    labels: { 'com.docker.compose.service': 'svc-bff' },
                    names: ['other'],
                }),
                'svc-bff'
            )
        ).toBe(true)
        expect(
            containerMatchesService(
                container({ labels: {}, names: ['svc-bff.2.xyz'] }),
                'svc-bff'
            )
        ).toBe(true)
        // A longer name that merely starts with the service name is another service.
        expect(
            containerMatchesService(
                container({ labels: {}, names: ['svc-bff-other.1.x'] }),
                'svc-bff'
            )
        ).toBe(false)
    })

    it('prefers a running container, then the first match', () => {
        const stopped = container({ id: 'old', running: false })
        const running = container({ id: 'new', running: true })
        expect(
            selectContainer([stopped, running], { service: 'svc-bff' })?.id
        ).toBe('new')
        expect(selectContainer([stopped], { service: 'svc-bff' })?.id).toBe(
            'old'
        )
        expect(
            selectContainer([stopped, running], { container: 'old' })?.id
        ).toBe('old')
        expect(selectContainer([], { service: 'svc-bff' })).toBeNull()
    })

    it('matches an exact container id or name only', () => {
        expect(containerMatchesName(container(), 'c1')).toBe(true)
        expect(containerMatchesName(container(), 'svc-bff.1.abc')).toBe(true)
        expect(containerMatchesName(container(), 'c')).toBe(false)
    })
})

describe('NodeLogs.stream', () => {
    it("streams this node's selected container with the bounded tail", async () => {
        const logCalls: { id: string; options: ContainerLogOptions }[] = []
        const events = await run(
            service.stream({ service: 'svc-bff', tail: 25, follow: false }),
            {
                docker: engine({
                    containers: [container()],
                    frames: framesOf(
                        { stream: 'stdout', line: 'hello' },
                        { stream: 'stderr', line: 'oops' }
                    ),
                    logCalls,
                }),
            }
        )

        expect(logCalls).toEqual([
            { id: 'c1', options: { tail: 25, follow: false } },
        ])
        await expect(collect(events)).resolves.toEqual([
            {
                type: 'line',
                container: 'svc-bff.1.abc',
                stream: 'stdout',
                line: 'hello',
            },
            {
                type: 'line',
                container: 'svc-bff.1.abc',
                stream: 'stderr',
                line: 'oops',
            },
            { type: 'ended' },
        ])
    })

    it('passes follow and a zero tail through unchanged', async () => {
        const logCalls: { id: string; options: ContainerLogOptions }[] = []
        const events = await run(
            service.stream({
                container: 'c1',
                tail: 0,
                follow: true,
                since: '15m',
            }),
            {
                docker: engine({
                    containers: [container()],
                    frames: framesOf({ stream: 'stdout', line: 'now' }),
                    logCalls,
                }),
            }
        )

        await collect(events)
        expect(logCalls).toEqual([
            { id: 'c1', options: { tail: 0, follow: true, since: '15m' } },
        ])
    })

    it('ends with a reason when the selector matches no container', async () => {
        const events = await run(
            service.stream({ service: 'missing', tail: 10, follow: false }),
            { docker: engine({ containers: [] }) }
        )

        await expect(collect(events)).resolves.toEqual([
            {
                type: 'ended',
                reason: "No service 'missing' on node node-a.",
            },
        ])
    })

    it("forwards to the named node's agent instead of reading this engine", async () => {
        const remote = eventsOf(
            {
                type: 'line',
                container: 'remote-1',
                stream: 'stdout',
                line: 'from b',
            },
            { type: 'ended' }
        )
        const call = vi.fn().mockResolvedValue(remote)
        const link = { call } as unknown as ClientLink<ClientContext>
        const agents = new NodeAgents.live(
            new Map([['node-b', agent('node-b')]]),
            new Map([['node-b', link]])
        )
        const neverRead = vi.fn(() => {
            throw new Error('the local engine must not be read')
        })
        const local = engine({ listContainers: neverRead })

        const events = await run(
            service.stream({
                node: 'node-b',
                service: 'svc-bff',
                tail: 200,
                follow: false,
            }),
            { docker: local, agents }
        )

        expect(call).toHaveBeenCalledWith(
            ['logs', 'stream'],
            {
                node: 'node-b',
                service: 'svc-bff',
                tail: 200,
                follow: false,
            },
            { context: {} }
        )
        await expect(collect(events)).resolves.toEqual([
            {
                type: 'line',
                container: 'remote-1',
                stream: 'stdout',
                line: 'from b',
            },
            { type: 'ended' },
        ])
        expect(neverRead).not.toHaveBeenCalled()
    })

    it('fails with MeshNoNode when the named node is unknown', async () => {
        const failure = await Effect.runPromise(
            Effect.flip(
                service
                    .stream({
                        node: 'ghost',
                        service: 'svc-bff',
                        tail: 200,
                        follow: false,
                    })
                    .pipe(
                        Effect.provideService(
                            DockerEngine,
                            engine({ containers: [] })
                        ),
                        Effect.provideService(NodeIdentity, {
                            nodeId: 'node-a',
                        }),
                        Effect.provideService(
                            NodeAgents,
                            new NodeAgents.live()
                        ),
                        Effect.provideService(
                            AgentLinkFactory,
                            agentLinkFactoryOver(() => ({
                                link: {
                                    call: () =>
                                        Promise.reject(new Error('unused')),
                                },
                                close: () => Promise.resolve(),
                                healthy: () => true,
                            }))
                        ),
                        Effect.provideService(
                            RelaySettings,
                            new RelaySettings.live()
                        )
                    )
            )
        )

        expect(failure).toBeInstanceOf(MeshNoNode)
    })
})
