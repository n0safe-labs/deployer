import { Cause, Effect, Exit, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FleetInvalid } from '../../core/fleet.errors'

import { MeshAgent } from './mesh-view.ports'
import { MeshAgentCallFailed, MeshView } from './mesh-view.service'

import type { ClientContext, ClientLink } from '@orpc/client'

const replica = {
    service: 'runtime',
    replicaId: 'r1',
    nodeId: 'node-a',
    address: 'x',
    load: 0.2,
    keys: ['c1'],
    generation: 1,
    expiresAt: 9,
}

const view = {
    self: { nodeId: 'node-a', address: 'a:1' },
    agents: [{ nodeId: 'node-b', address: 'b:1' }],
}

/** An agent that answers by procedure path; an `Error` is thrown, so a test can name the code the agent would carry. */
function agentAnswering(answers: Record<string, unknown>) {
    return {
        call: vi.fn((path: string[]) => {
            const answer = answers[path.join('.')]
            return answer instanceof Error
                ? Promise.reject(answer)
                : Promise.resolve(answer)
        }),
    } as unknown as ClientLink<ClientContext>
}

/** The service with its agent replaced: `undefined` is a node with no agent. The admin door defaults to the same fake. */
function meshViewOver(
    link: () => ClientLink<ClientContext> | undefined,
    adminLink: () => ClientLink<ClientContext> | undefined = link
) {
    return provideTo(
        new MeshView.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(MeshAgent, {
                    link,
                    adminLink,
                    standalone: () => Effect.succeed({ nodeId: 'alone' }),
                })
            ) as Effect.Effect<unknown>
    )
}

const failureOf = async (effect: Effect.Effect<unknown, unknown>) => {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected a failure')
    return Cause.squash(exit.cause)
}

describe('MeshView', () => {
    it('lists every node in stable nodeId order, marking only this node as self', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': {
                    self: { nodeId: 'node-b', address: 'b:1' },
                    agents: [{ nodeId: 'node-a', address: 'a:1' }],
                },
            })
        )

        expect((await Effect.runPromise(service.peers())).items).toEqual([
            {
                nodeId: 'node-a',
                address: 'a:1',
                local: false,
                isSelf: false,
                version: '',
            },
            {
                nodeId: 'node-b',
                address: 'b:1',
                local: true,
                isSelf: true,
                version: '',
            },
        ])
    })

    it('names every node and replica by the platform id the API labelled it with, not its agent id', async () => {
        const platformId = '0190a000-0000-7000-8000-00000000000a'
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': {
                    self: {
                        nodeId: 'node-agent-a',
                        address: 'a:1',
                        labels: { 'deployer.node-id': platformId },
                    },
                    agents: [],
                },
                'directory.snapshot': {
                    replicas: [{ ...replica, nodeId: 'node-agent-a' }],
                },
            })
        )

        expect(await Effect.runPromise(service.localNode())).toEqual({
            nodeId: platformId,
            address: 'a:1',
            local: true,
            isSelf: true,
            version: '',
        })
        const snapshot = await Effect.runPromise(service.snapshot())
        expect(snapshot.nodes[0]?.nodeId).toBe(platformId)
        expect(snapshot.replicas[0]?.nodeId).toBe(platformId)
    })

    it('issues a join token over the admin door, never the service door', async () => {
        const serviceLink = agentAnswering({})
        const adminLink = agentAnswering({
            'roster.token': { token: 't', expiresAt: 5 },
        })
        const service = meshViewOver(
            () => serviceLink,
            () => adminLink
        )

        expect(
            await Effect.runPromise(service.issueToken({ ttlMs: 1000 }))
        ).toEqual({ token: 't', expiresAt: 5 })
        expect(adminLink.call).toHaveBeenCalledWith(
            ['roster', 'token'],
            { ttlMs: 1000 },
            expect.anything()
        )
    })

    it('reports the current admission from node.status, and nothing when the agent predates it', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'node.status': {
                    overlayAdmission: {
                        salt: 2,
                        address: '10.88.0.9',
                        attempts: 3,
                        admitted: false,
                    },
                },
            })
        )
        expect(await Effect.runPromise(service.overlayAdmission())).toEqual({
            salt: 2,
            address: '10.88.0.9',
            attempts: 3,
            admitted: false,
        })

        const older = meshViewOver(() => agentAnswering({ 'node.status': {} }))
        expect(await Effect.runPromise(older.overlayAdmission())).toBeNull()

        const none = meshViewOver(() => undefined)
        expect(await Effect.runPromise(none.overlayAdmission())).toBeNull()
    })

    it('retries the overlay admission over the admin door and surfaces the attempt and outcome', async () => {
        const serviceLink = agentAnswering({})
        const adminLink = agentAnswering({
            'node.retryOverlayAdmission': {
                salt: 3,
                address: '10.88.1.7',
                attempts: 2,
                admitted: true,
            },
        })
        const service = meshViewOver(
            () => serviceLink,
            () => adminLink
        )

        expect(
            await Effect.runPromise(service.retryOverlayAdmission())
        ).toEqual({
            salt: 3,
            address: '10.88.1.7',
            attempts: 2,
            admitted: true,
        })
        expect(adminLink.call).toHaveBeenCalledWith(
            ['node', 'retryOverlayAdmission'],
            {},
            expect.anything()
        )
        expect(serviceLink.call).not.toHaveBeenCalled()
    })

    it('refuses a retry with no admin door instead of pretending it moved', async () => {
        const service = meshViewOver(
            () => agentAnswering({}),
            () => undefined
        )

        expect(await failureOf(service.retryOverlayAdmission())).toBeInstanceOf(
            FleetInvalid
        )
    })

    it('is a swarm of one without an agent', async () => {
        const service = meshViewOver(() => undefined)

        expect(await Effect.runPromise(service.localNode())).toEqual({
            nodeId: 'alone',
            address: '',
            local: true,
            isSelf: true,
            version: '',
        })
        expect((await Effect.runPromise(service.snapshot())).replicas).toEqual(
            []
        )
        expect(
            await Effect.runPromise(service.lookup({ service: 'runtime' }))
        ).toEqual({
            found: false,
            replica: null,
            reason: null,
        })
        expect(
            await failureOf(service.issueToken({ ttlMs: 1000 }))
        ).toBeInstanceOf(FleetInvalid)
    })

    it('answers a snapshot with the replicas of the directory, without the lease fields', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': view,
                'directory.snapshot': { replicas: [replica] },
            })
        )

        const snapshot = await Effect.runPromise(service.snapshot())

        expect(snapshot.replicas).toEqual([
            {
                service: 'runtime',
                replicaId: 'r1',
                nodeId: 'node-a',
                load: 0.2,
                keys: ['c1'],
            },
        ])
        expect(snapshot.nodes).toHaveLength(2)
    })

    it('reports an all-scope snapshot with the node ids it covers', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': view,
                'directory.snapshot': { replicas: [] },
            })
        )

        const snapshot = await Effect.runPromise(service.snapshot())

        expect(snapshot.scope).toEqual({
            mode: 'all',
            nodeIds: ['node-a', 'node-b'],
            selfNodeId: 'node-a',
            partial: false,
            observedAt: snapshot.generatedAt,
        })
        expect(snapshot.nodes.map((node) => node.isSelf)).toEqual([true, false])
        // `local` stays for the payloads that predate `isSelf`.
        expect(snapshot.nodes.map((node) => node.local)).toEqual([true, false])
    })

    it('filters nodes and replicas to the selected ids, and calls the scope selected', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': view,
                'directory.snapshot': {
                    replicas: [
                        replica,
                        { ...replica, replicaId: 'r2', nodeId: 'node-b' },
                    ],
                },
            })
        )

        const snapshot = await Effect.runPromise(
            service.snapshot({ nodeIds: ['node-b'] })
        )

        expect(snapshot.nodes).toEqual([
            {
                nodeId: 'node-b',
                address: 'b:1',
                local: false,
                isSelf: false,
                version: '',
            },
        ])
        expect(snapshot.replicas.map((item) => item.replicaId)).toEqual(['r2'])
        expect(snapshot.scope).toEqual({
            mode: 'selected',
            nodeIds: ['node-b'],
            selfNodeId: 'node-a',
            partial: false,
            observedAt: snapshot.generatedAt,
        })
    })

    it('marks a selected scope partial when a requested node is not in the mesh', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': view,
                'directory.snapshot': { replicas: [] },
            })
        )

        const snapshot = await Effect.runPromise(
            service.snapshot({ nodeIds: ['node-a', 'node-z'] })
        )

        expect(snapshot.nodes.map((node) => node.nodeId)).toEqual(['node-a'])
        expect(snapshot.scope).toMatchObject({
            mode: 'selected',
            nodeIds: ['node-a', 'node-z'],
            partial: true,
        })
    })

    it('reports a local scope when this node has no agent', async () => {
        const service = meshViewOver(() => undefined)

        const snapshot = await Effect.runPromise(service.snapshot())

        expect(snapshot.scope).toEqual({
            mode: 'local',
            nodeIds: ['alone'],
            selfNodeId: 'alone',
            partial: true,
            observedAt: snapshot.generatedAt,
        })
        expect(snapshot.nodes).toEqual([
            {
                nodeId: 'alone',
                address: '',
                local: true,
                isSelf: true,
                version: '',
            },
        ])
    })

    it('filters the peer list to the selected ids', async () => {
        const service = meshViewOver(() =>
            agentAnswering({ 'roster.view': view })
        )

        const peers = await Effect.runPromise(
            service.peers({ nodeIds: ['node-b'] })
        )

        expect(peers.items.map((node) => node.nodeId)).toEqual(['node-b'])
        expect(peers.scope).toMatchObject({
            mode: 'selected',
            nodeIds: ['node-b'],
            selfNodeId: 'node-a',
            partial: false,
        })
    })

    it('says not found when the directory has no live replica', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'directory.resolve': Object.assign(new Error('none'), {
                    code: 'NOT_FOUND',
                }),
            })
        )

        expect(
            await Effect.runPromise(
                service.lookup({ service: 'runtime', key: 'c9' })
            )
        ).toEqual({ found: false, replica: null, reason: null })
    })

    it('names the replica a lookup would reach, and why', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'directory.resolve': { replica, reason: 'key-holder' },
            })
        )

        expect(
            await Effect.runPromise(
                service.lookup({ service: 'runtime', key: 'c1' })
            )
        ).toMatchObject({
            found: true,
            reason: 'key-holder',
            replica: { replicaId: 'r1' },
        })
    })

    it('fails with a typed error, not a raw one, when the agent errors with anything but not-found', async () => {
        const service = meshViewOver(() =>
            agentAnswering({
                'directory.resolve': Object.assign(new Error('boom'), {
                    code: 'INTERNAL',
                }),
            })
        )

        expect(
            await failureOf(service.lookup({ service: 'runtime' }))
        ).toBeInstanceOf(MeshAgentCallFailed)
    })

    it('does not trust an answer that is not the shape it asked for', async () => {
        const service = meshViewOver(() =>
            agentAnswering({ 'roster.view': { self: 'nobody' } })
        )

        expect(await failureOf(service.peers())).toBeInstanceOf(
            MeshAgentCallFailed
        )
    })

    it('issues the token the agent returns', async () => {
        const service = meshViewOver(() =>
            agentAnswering({ 'roster.token': { token: 't', expiresAt: 5 } })
        )

        expect(
            await Effect.runPromise(service.issueToken({ ttlMs: 1000 }))
        ).toEqual({
            token: 't',
            expiresAt: 5,
        })
    })

    it('says the agent is unreachable in a snapshot instead of emitting nothing', async () => {
        vi.useFakeTimers()
        const answers: Record<string, unknown> = {
            'roster.view': view,
            'directory.snapshot': { replicas: [] },
        }
        const service = meshViewOver(() => agentAnswering(answers))
        const topology = await Effect.runPromise(service.topology({}, 1000))
        const seen: (boolean | undefined)[] = []

        const fiber = Effect.runFork(
            Stream.runForEach(topology, (snapshot) =>
                Effect.sync(() => seen.push(snapshot.available))
            )
        )
        await vi.advanceTimersByTimeAsync(1000)
        expect(seen).toEqual([true])

        // The agent process dies: the next tick is an explicit unavailable snapshot, not the end of the stream.
        answers['roster.view'] = new Error('socket closed')
        await vi.advanceTimersByTimeAsync(1000)
        expect(seen).toEqual([true, false])

        fiber.interruptUnsafe()
        vi.useRealTimers()
    })

    it('sends a topology snapshot, and another only when something changed', async () => {
        vi.useFakeTimers()
        const answers: Record<string, unknown> = {
            'roster.view': view,
            'directory.snapshot': { replicas: [] },
        }
        const service = meshViewOver(() => agentAnswering(answers))
        const topology = await Effect.runPromise(service.topology({}, 1000))
        const seen: number[] = []

        // The producer is a Stream now: run it on a fiber and interrupt that fiber to unsubscribe —
        // the same lifecycle the Observable's `unsubscribe()` expressed.
        const fiber = Effect.runFork(
            Stream.runForEach(topology, (snapshot) =>
                Effect.sync(() => seen.push(snapshot.nodes.length))
            )
        )
        await vi.advanceTimersByTimeAsync(2500)
        expect(seen).toEqual([2])
        answers['roster.view'] = { ...view, agents: [] }
        await vi.advanceTimersByTimeAsync(1000)
        expect(seen).toEqual([2, 1])

        fiber.interruptUnsafe()
        vi.useRealTimers()
    })

    it('scopes the topology stream like the snapshot it repeats', async () => {
        vi.useFakeTimers()
        const service = meshViewOver(() =>
            agentAnswering({
                'roster.view': view,
                'directory.snapshot': { replicas: [] },
            })
        )
        const topology = await Effect.runPromise(
            service.topology({ nodeIds: ['node-b'] }, 1000)
        )
        const seen: { nodes: number; mode: string | undefined }[] = []

        const fiber = Effect.runFork(
            Stream.runForEach(topology, (snapshot) =>
                Effect.sync(() =>
                    seen.push({
                        nodes: snapshot.nodes.length,
                        mode: snapshot.scope?.mode,
                    })
                )
            )
        )
        await vi.advanceTimersByTimeAsync(1000)
        expect(seen).toEqual([{ nodes: 1, mode: 'selected' }])

        fiber.interruptUnsafe()
        vi.useRealTimers()
    })

    it('issues an operator admission over the admin door, with the operator kind and its scope', async () => {
        const serviceLink = agentAnswering({})
        const adminLink = agentAnswering({
            'roster.token': { token: 'guest', expiresAt: 99 },
        })
        const service = meshViewOver(
            () => serviceLink,
            () => adminLink
        )

        expect(
            await Effect.runPromise(
                service.issueAdmission({
                    ttlMs: 14_400_000,
                    scope: ['console'],
                })
            )
        ).toEqual({ token: 'guest', expiresAt: 99 })
        expect(adminLink.call).toHaveBeenCalledWith(
            ['roster', 'token'],
            {
                ttlMs: 14_400_000,
                nodeId: undefined,
                kind: 'operator',
                scope: ['console'],
            },
            expect.anything()
        )
        expect(serviceLink.call).not.toHaveBeenCalled()
    })

    it('lists admissions and their audit, and refuses to invent one without an agent', async () => {
        const adminLink = agentAnswering({
            'roster.admissions': {
                admissions: [
                    {
                        nodeId: 'guest-1',
                        kind: 'operator',
                        scope: ['console'],
                        issuedAt: 1,
                        expiresAt: 2,
                        issuer: 'node-a',
                    },
                ],
                events: [
                    {
                        at: 1,
                        action: 'issue',
                        subject: 'token:t1',
                        actor: 'node-a',
                    },
                ],
            },
        })
        const service = meshViewOver(
            () => agentAnswering({}),
            () => adminLink
        )

        expect(await Effect.runPromise(service.listAdmissions())).toEqual({
            admissions: [
                {
                    nodeId: 'guest-1',
                    kind: 'operator',
                    scope: ['console'],
                    issuedAt: 1,
                    expiresAt: 2,
                    issuer: 'node-a',
                },
            ],
            events: [
                {
                    at: 1,
                    action: 'issue',
                    subject: 'token:t1',
                    actor: 'node-a',
                },
            ],
        })

        const standalone = meshViewOver(() => undefined)
        expect(await Effect.runPromise(standalone.listAdmissions())).toEqual({
            admissions: [],
            events: [],
        })
    })

    it('revokes an admission through the replicated block, over the admin door', async () => {
        const adminLink = agentAnswering({
            'roster.block': { blocked: ['guest-1'] },
        })
        const service = meshViewOver(
            () => agentAnswering({}),
            () => adminLink
        )

        expect(
            await Effect.runPromise(
                service.revokeAdmission({ nodeId: 'guest-1' })
            )
        ).toEqual({ blocked: ['guest-1'] })
        expect(adminLink.call).toHaveBeenCalledWith(
            ['roster', 'block'],
            { nodeId: 'guest-1' },
            expect.anything()
        )
    })

    it('describes an invite without consuming it, and answers "nothing" rather than failing', async () => {
        const adminLink = agentAnswering({
            'roster.describeAdmission': {
                admission: {
                    kind: 'operator',
                    scope: ['mesh'],
                    expiresAt: 9,
                    issuer: 'node-a',
                },
                address: 'ws://a:1',
            },
        })
        const service = meshViewOver(
            () => agentAnswering({}),
            () => adminLink
        )

        expect(
            await Effect.runPromise(service.describeAdmission({ token: 't' }))
        ).toEqual({
            admission: {
                kind: 'operator',
                scope: ['mesh'],
                expiresAt: 9,
                issuer: 'node-a',
            },
            address: 'ws://a:1',
        })

        const refusing = meshViewOver(
            () => agentAnswering({}),
            () =>
                agentAnswering({ 'roster.describeAdmission': new Error('no') })
        )
        expect(
            await Effect.runPromise(
                refusing.describeAdmission({ token: 'bad' })
            )
        ).toEqual({ admission: null, address: null })
    })
})
