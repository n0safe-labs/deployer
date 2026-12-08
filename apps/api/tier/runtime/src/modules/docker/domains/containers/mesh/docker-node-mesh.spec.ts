import { ORPCError, type ClientContext, type ClientLink } from '@orpc/client'
import { describe, expect, it, vi } from 'vitest'

import { type NodeAgent, dockerNodeMeshOver } from './docker-node-mesh'

type Handler = (path: string[], input: unknown) => unknown

/**
 * The agent of the node this runtime runs on, as the runtime sees it: a directory of replicas, and a relay that hands a
 * call to the node it is pinned to. The nodes answer with the handlers a test gives them.
 */
function agentWith(options: {
    replicas: { replicaId: string; nodeId: string }[]
    nodes: Record<string, Handler>
    keyHolders?: Record<string, string>
    now?: () => number
    skipMs?: number
    log?: (message: string) => void
}) {
    const relayed: { node?: string; key?: string; path: string[] }[] = []
    const link: ClientLink<ClientContext> = {
        call: (path, input) => {
            const [group, name] = path
            if (group === 'directory' && name === 'snapshot') {
                return Promise.resolve({
                    replicas: options.replicas.map((replica) => ({
                        service: 'runtime',
                        ...replica,
                    })),
                })
            }
            if (group === 'directory' && name === 'resolve') {
                const { key } = input as { key: string }
                const holder = options.keyHolders?.[key]
                const replica =
                    options.replicas.find(
                        (candidate) => candidate.nodeId === holder
                    ) ?? options.replicas[0]
                return Promise.resolve({
                    reason: holder ? 'key-holder' : 'least-loaded',
                    replica: { service: 'runtime', ...replica },
                })
            }
            const request = input as {
                node?: string
                key?: string
                path: string[]
                input: unknown
            }
            relayed.push({
                node: request.node,
                key: request.key,
                path: request.path,
            })
            const handler =
                request.node === undefined
                    ? undefined
                    : options.nodes[request.node]
            return Promise.resolve(
                (async function* () {
                    await Promise.resolve()
                    if (!handler)
                        throw new ORPCError('NOT_FOUND', {
                            message: 'no such node',
                        })
                    yield {
                        kind: 'value',
                        value: await handler(request.path, request.input),
                    }
                })()
            )
        },
    }
    const holder: NodeAgent = { link, selfReplicaId: 'runtime-a' }
    return {
        mesh: dockerNodeMeshOver(holder, {
            ...(options.now === undefined ? {} : { now: options.now }),
            ...(options.skipMs === undefined ? {} : { skipMs: options.skipMs }),
            log: options.log ?? (() => undefined),
        }),
        relayed,
        holder,
    }
}

const replicas = [
    { replicaId: 'runtime-a', nodeId: 'A' },
    { replicaId: 'runtime-b', nodeId: 'B' },
    { replicaId: 'runtime-c', nodeId: 'C' },
]

describe('dockerNodeMesh', () => {
    describe('a question for every node', () => {
        it('asks every node, this one included, because a list is the union of what each node holds, and names each answer after the node that gave it', async () => {
            const page = (id: string, daemonId: string) => ({
                data: [{ id }],
                meta: { total: 1, limit: 20, offset: 0, hasMore: false },
                daemonId,
            })
            const { mesh, relayed } = agentWith({
                replicas,
                nodes: {
                    A: () => page('a1', 'daemon-a'),
                    B: () => page('b1', 'daemon-b'),
                    C: () => page('c1', 'daemon-c'),
                },
            })

            const result = await mesh.listContainersAcrossInstances({
                query: { limit: 20, offset: 0 },
            })

            expect(relayed.map((call) => call.node).sort()).toEqual([
                'A',
                'B',
                'C',
            ])
            expect(
                result.responses
                    .map((response) => [
                        response.responderNodeId,
                        response.responderDaemonId,
                    ])
                    .sort()
            ).toEqual([
                ['A', 'daemon-a'],
                ['B', 'daemon-b'],
                ['C', 'daemon-c'],
            ])
            expect(result.metrics).toMatchObject({
                expectedResponders: 3,
                receivedResponses: 3,
                timedOut: false,
            })
        })

        it('goes on without a node that fails', async () => {
            const { mesh } = agentWith({
                replicas,
                nodes: {
                    A: () => ({ catalog: { a: true } }),
                    B: () => Promise.reject(new Error('docker is down')),
                    C: () => ({ catalog: { c: true } }),
                },
            })

            const result = await mesh.listRuntimeCatalogAcrossInstances({})

            expect(
                result.responses
                    .map((response) => response.responderNodeId)
                    .sort()
            ).toEqual(['A', 'C'])
        })

        it('stops as soon as it has as many answers as it was told to want', async () => {
            const { mesh } = agentWith({
                replicas,
                nodes: {
                    B: () => ({ detail: { id: 'b' } }),
                    // Never answers: early termination must not wait for it.
                    C: () => new Promise(() => undefined),
                },
            })

            const result = await mesh.inspectImageAcrossInstances(
                { query: { imageId: 'img' } },
                { maxCollectedResponses: 1 }
            )

            expect(result.responses).toHaveLength(1)
            expect(result.stoppedEarly).toBe(true)
        })

        it('gives up on a node that does not answer in time, keeping the answers it has', async () => {
            const { mesh } = agentWith({
                replicas,
                nodes: {
                    A: () => ({ catalog: { a: true } }),
                    B: () => ({ catalog: { b: true } }),
                    C: () => new Promise(() => undefined),
                },
            })

            const result = await mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 50 }
            )

            expect(
                result.responses
                    .map((response) => response.responderNodeId)
                    .sort()
            ).toEqual(['A', 'B'])
            expect(result.metrics.timedOut).toBe(true)
        })

        it('asks the nodes for a terminal session, which is not announced as a key, and uses the first answer', async () => {
            const { mesh } = agentWith({
                replicas,
                nodes: {
                    B: () =>
                        Promise.reject(new Error('terminal session not found')),
                    C: () => ({ ok: true, timestamp: 't' }),
                },
            })

            const result = await mesh.sendContainerTerminalInputAcrossInstances(
                { body: { sessionId: 's1', input: 'ls\n' } },
                { maxCollectedResponses: 1 }
            )

            expect(result.responses).toEqual([
                { ack: { ok: true, timestamp: 't' }, responderNodeId: 'C' },
            ])
        })
    })

    describe('a question about a container', () => {
        it('asks the node that announced the container, and only that one', async () => {
            const { mesh, relayed } = agentWith({
                replicas,
                keyHolders: { c1: 'C' },
                nodes: {
                    B: () => Promise.reject(new Error('not asked')),
                    C: () => ({ generatedAt: 't', entries: [] }),
                },
            })

            const result = await mesh.listContainerLogsSnapshotAcrossInstances({
                query: { containerId: 'c1' },
            })

            expect(result.responses).toEqual([
                {
                    snapshot: { generatedAt: 't', entries: [] },
                    responderNodeId: 'C',
                },
            ])
            expect(relayed).toEqual([
                {
                    node: 'C',
                    key: 'c1',
                    path: ['mesh', 'node', 'runtime', 'logs'],
                },
            ])
        })

        it('asks the other nodes when the one that announced it cannot answer', async () => {
            const { mesh, relayed } = agentWith({
                replicas,
                keyHolders: { c1: 'B' },
                nodes: {
                    B: () => Promise.reject(new Error('engine hiccup')),
                    C: () => ({ ok: true, timestamp: 't' }),
                },
            })

            const result = await mesh.writeContainerFileAcrossInstances(
                { body: { containerId: 'c1', path: '/a', content: 'x' } },
                { maxCollectedResponses: 1 }
            )

            expect(result.responses).toEqual([
                { ack: { ok: true, timestamp: 't' }, responderNodeId: 'C' },
            ])
            expect(relayed.map((call) => call.node)).toEqual(['B', 'C'])
        })

        it('asks every other node when nobody has announced the container yet', async () => {
            const { mesh, relayed } = agentWith({
                replicas,
                nodes: {
                    B: () => Promise.reject(new Error('no such container')),
                    C: () => ({ detail: { id: 'c1' } }),
                },
            })

            const result = await mesh.inspectContainerAcrossInstances({
                query: { containerId: 'c1' },
            })

            expect(result.responses).toEqual([
                { detail: { id: 'c1' }, responderNodeId: 'C' },
            ])
            expect(relayed.map((call) => call.node).sort()).toEqual(['B', 'C'])
        })

        it('does not ask its own node, which the caller has already tried', async () => {
            const { mesh, relayed } = agentWith({
                replicas,
                keyHolders: { c1: 'A' },
                nodes: { B: () => ({ ok: true, timestamp: 't' }) },
            })

            await mesh.deleteContainerPathAcrossInstances(
                { body: { containerId: 'c1', path: '/a' } },
                { maxCollectedResponses: 1 }
            )

            expect(relayed.every((call) => call.node !== 'A')).toBe(true)
        })
    })

    describe('with no one to ask', () => {
        it('answers with nobody when the runtime has no agent, as a lone node always did', async () => {
            const { mesh, holder } = agentWith({ replicas, nodes: {} })
            holder.link = undefined

            const result = await mesh.listContainersAcrossInstances({
                query: { limit: 20, offset: 0 },
            })

            expect(result.responses).toEqual([])
            expect(result.reason).toBe('unavailable')
            expect(result.metrics.timedOut).toBe(false)
        })

        it('answers with nobody when the agent cannot be reached', async () => {
            const { mesh, holder } = agentWith({ replicas, nodes: {} })
            holder.link = {
                call: vi.fn().mockRejectedValue(new Error('agent restarting')),
            }

            expect(
                (await mesh.listRuntimeCatalogAcrossInstances({})).responses
            ).toEqual([])
            expect(
                (
                    await mesh.inspectContainerAcrossInstances({
                        query: { containerId: 'c1' },
                    })
                ).responses
            ).toEqual([])
        })

        it('answers with nobody when this is the only node and it cannot answer for itself yet', async () => {
            const { mesh } = agentWith({ replicas: [], nodes: {} })

            const result = await mesh.listContainersAcrossInstances({
                query: { limit: 20, offset: 0 },
            })

            expect(result.responses).toEqual([])
            expect(result.metrics.expectedResponders).toBe(0)
        })
    })

    describe('the negative cache', () => {
        const catalog = (node: string) => ({ catalog: { [node]: true } })

        it('names the node that did not answer and skips dialling it for the window', async () => {
            const now = 1_000
            const { mesh, relayed } = agentWith({
                replicas,
                now: () => now,
                skipMs: 5_000,
                nodes: {
                    A: () => catalog('a'),
                    B: () => catalog('b'),
                    C: () => new Promise(() => undefined),
                },
            })

            const first = await mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 20 }
            )

            expect(first.metrics.timedOut).toBe(true)
            expect(first.metrics.failedNodes).toEqual(['C'])

            relayed.length = 0
            const second = await mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 20 }
            )

            expect(second.metrics.skippedNodes).toEqual(['C'])
            expect(second.metrics.timedOut).toBe(false)
            expect(relayed.map((call) => call.node).sort()).toEqual(['A', 'B'])
        })

        it('retries the node once the window has passed, and a successful answer clears its entry', async () => {
            let now = 1_000
            let cAnswers = false
            const { mesh, relayed } = agentWith({
                replicas,
                now: () => now,
                skipMs: 5_000,
                nodes: {
                    A: () => catalog('a'),
                    B: () => catalog('b'),
                    C: () =>
                        cAnswers ? catalog('c') : new Promise(() => undefined),
                },
            })

            await mesh.listRuntimeCatalogAcrossInstances({}, { timeoutMs: 20 })
            expect(relayed.map((call) => call.node)).toContain('C')

            now = 6_001
            cAnswers = true
            relayed.length = 0
            const retried = await mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 20 }
            )

            expect(relayed.map((call) => call.node).sort()).toEqual([
                'A',
                'B',
                'C',
            ])
            expect(retried.metrics.skippedNodes).toEqual([])
            expect(
                retried.responses.map((response) => response.responderNodeId)
            ).toContain('C')

            // The answer cleared the entry: the next call within what would have been the window dials C again.
            relayed.length = 0
            await mesh.listRuntimeCatalogAcrossInstances({}, { timeoutMs: 20 })
            expect(relayed.map((call) => call.node)).toContain('C')
        })

        it('lets a concurrent answer clear the failure an earlier call recorded', async () => {
            const now = 1_000
            let release: (() => void) | undefined
            const pending = new Promise<void>((resolve) => {
                release = resolve
            })
            const { mesh, relayed } = agentWith({
                replicas,
                now: () => now,
                skipMs: 5_000,
                nodes: {
                    A: () => catalog('a'),
                    B: () => catalog('b'),
                    C: () => pending.then(() => catalog('c')),
                },
            })

            const timesOut = mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 20 }
            )
            const answers = mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 1_000 }
            )
            await vi.waitFor(() => {
                expect(
                    relayed.filter((call) => call.node === 'C')
                ).toHaveLength(2)
            })

            expect((await timesOut).metrics.failedNodes).toEqual(['C'])
            release?.()
            await answers

            // The second call answered from C after the first recorded the timeout: the entry must be gone, so a
            // third call inside the window dials C instead of skipping it.
            relayed.length = 0
            const third = await mesh.listRuntimeCatalogAcrossInstances(
                {},
                { timeoutMs: 1_000 }
            )
            expect(relayed.map((call) => call.node)).toContain('C')
            expect(third.metrics.skippedNodes).toEqual([])
        })

        it('stops asking the directory while its own failure window is live', async () => {
            let now = 1_000
            let directoryCalls = 0
            const logs: string[] = []
            const holder: NodeAgent = {
                link: {
                    call: () => {
                        directoryCalls += 1
                        return Promise.reject(new Error('agent restarting'))
                    },
                },
                selfReplicaId: 'runtime-a',
            }
            const mesh = dockerNodeMeshOver(holder, {
                now: () => now,
                skipMs: 5_000,
                log: (message) => logs.push(message),
            })

            const first = await mesh.listContainersAcrossInstances({
                query: { limit: 20, offset: 0 },
            })

            expect(first.reason).toBe('unavailable')
            expect(first.metrics.timedOut).toBe(false)
            expect(directoryCalls).toBe(1)
            expect(logs).toHaveLength(1)
            expect(logs[0]).toContain('retrying after')

            now = 6_001
            const second = await mesh.listContainersAcrossInstances({
                query: { limit: 20, offset: 0 },
            })

            expect(second.reason).toBe('unavailable')
            expect(directoryCalls).toBe(2)
        })
    })
})
