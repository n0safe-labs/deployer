import { Cause, Effect, Exit, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    NodeAgentLookupInput,
    NodeAgentLookupResult,
    NodeAgentNode,
    NodeAgentOverlayAdmission,
    NodeAgentSnapshot,
} from '@deployer/contracts-entities'
import type { IngressState, MeshMemberView } from '@deployer/fleet-contracts'

import { MeshViewUnavailable } from '../mesh-view.errors'
import { MeshViewClientsPort } from '../mesh-view.clients.port'

import { MeshViewService } from './mesh-view.service'

const OBSERVED_AT = '2026-12-08T10:00:00.000Z'

const node = (
    nodeId: string,
    overrides: Partial<NodeAgentNode> = {}
): NodeAgentNode => ({
    nodeId,
    address: '',
    local: false,
    isSelf: false,
    ...overrides,
})

const member = (
    memberId: string,
    overrides: Partial<MeshMemberView> = {}
): MeshMemberView => ({
    memberId,
    name: memberId,
    kind: 'node',
    address: '10.0.0.2',
    state: 'active',
    self: false,
    labels: {},
    endpoints: [],
    lastSeenAt: '2026-12-08T09:59:00.000Z',
    stale: false,
    link: {
        path: 'direct',
        endpoint: null,
        latestHandshakeAt: '2026-12-08T09:58:00.000Z',
    },
    ...overrides,
})

const snapshot: NodeAgentSnapshot = {
    generatedAt: OBSERVED_AT,
    nodes: [
        node('node-a', {
            address: '10.0.0.1',
            local: true,
            isSelf: true,
            version: '1.4.0',
        }),
        node('node-b', { address: '10.0.0.2', version: '' }),
        node('node-c', { address: '' }),
        node('node-d', { address: '10.0.0.4', version: '1.4.0' }),
        node('node-e', { address: '10.0.0.5', version: '1.4.0' }),
    ],
    replicas: [
        {
            service: 'runtime',
            replicaId: 'r1',
            nodeId: 'node-a',
            load: 0.2,
            keys: [],
        },
        {
            service: 'project',
            replicaId: 'r2',
            nodeId: 'node-a',
            load: 0.75,
            keys: ['session-1'],
        },
        {
            service: 'runtime',
            replicaId: 'r3',
            nodeId: 'node-b',
            load: 0.4,
            keys: [],
        },
    ],
    available: true,
    error: null,
    scope: {
        mode: 'all',
        nodeIds: ['node-a', 'node-b', 'node-c', 'node-d', 'node-e'],
        selfNodeId: 'node-a',
        partial: false,
        observedAt: OBSERVED_AT,
    },
}

/**
 * The ingress mesh slice, only as far as the peers/local reads touch it: the members and the
 * aggregate health. `IngressState` is the fleet's type, so the fixture cannot invent a field.
 */
const ingress: Pick<IngressState, 'mesh'> = {
    mesh: {
        available: true,
        health: 'healthy',
        clusterId: 'cluster-1',
        cidr: '10.0.0.0/24',
        address: '10.0.0.1',
        listenPort: 51_820,
        interfaceUp: true,
        members: [
            member('node-b', {
                link: {
                    path: 'relay',
                    endpoint: null,
                    latestHandshakeAt: '2026-12-08T09:58:00.000Z',
                },
            }),
            // The roster names a different mesh id; the platform id is the label.
            member('swarm-c', {
                labels: { 'deployer.node-id': 'node-c' },
                stale: true,
                lastSeenAt: '2026-12-08T09:40:00.000Z',
                link: {
                    path: 'passive',
                    endpoint: null,
                    latestHandshakeAt: null,
                },
            }),
            member('node-e', {
                state: 'left',
                link: {
                    path: 'direct',
                    endpoint: null,
                    latestHandshakeAt: null,
                },
            }),
        ],
        doors: [],
        lastGossipAt: '2026-12-08T09:59:30.000Z',
        lastError: null,
    },
}

const localNode: NodeAgentNode = {
    nodeId: 'node-a',
    address: '10.0.0.1',
    local: true,
    isSelf: true,
    version: '1.4.0',
}

const overlayAdmission: NodeAgentOverlayAdmission = {
    salt: 3,
    address: '10.0.0.1',
    attempts: 1,
    admitted: true,
}

/** An RxJS-shaped source: the service only ever subscribes to it once. */
function observableOf(value: NodeAgentSnapshot) {
    return {
        subscribe(observer: {
            next: (item: NodeAgentSnapshot) => void
            complete?: () => void
        }) {
            observer.next(value)
            observer.complete?.()
            return { unsubscribe: () => undefined }
        },
    }
}

type Answers = {
    readonly membershipSnapshot?: () => Effect.Effect<
        NodeAgentSnapshot,
        unknown
    >
    readonly getLocalNode?: () => Effect.Effect<NodeAgentNode, unknown>
    readonly overlayAdmission?: () => Effect.Effect<
        NodeAgentOverlayAdmission | null,
        unknown
    >
    readonly getIngress?: () => Effect.Effect<
        Pick<IngressState, 'mesh'>,
        unknown
    >
    readonly lookupResource?: (
        input: NodeAgentLookupInput
    ) => Effect.Effect<NodeAgentLookupResult, unknown>
    readonly streamTopology?: () => Effect.Effect<unknown, unknown>
}

/** The service over a fake fleet client whose `bindEffect` answers every contract with the same object. */
function makeService(answers: Answers = {}) {
    const fleet = {
        membershipSnapshot: vi.fn(
            answers.membershipSnapshot ?? (() => Effect.succeed(snapshot))
        ),
        getLocalNode: vi.fn(
            answers.getLocalNode ?? (() => Effect.succeed(localNode))
        ),
        overlayAdmission: vi.fn(
            answers.overlayAdmission ?? (() => Effect.succeed(overlayAdmission))
        ),
        getIngress: vi.fn(
            answers.getIngress ?? (() => Effect.succeed(ingress))
        ),
        lookupResource: vi.fn(
            answers.lookupResource ??
                (() =>
                    Effect.succeed({
                        found: false,
                        replica: null,
                        reason: null,
                    }))
        ),
        streamTopology: vi.fn(
            answers.streamTopology ??
                (() => Effect.succeed(observableOf(snapshot)))
        ),
    }
    const bindEffect = vi.fn(() => fleet)
    const service = provideTo(new MeshViewService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(MeshViewClientsPort, { bindEffect } as never)
        )
    )
    return { service, fleet, bindEffect }
}

describe('the mesh view screens', () => {
    it('maps every peer, joining the overlay member by mesh id or platform label', async () => {
        const { service, fleet } = makeService()

        const result = await Effect.runPromise(service.peers({}))

        expect(fleet.membershipSnapshot).toHaveBeenCalledWith({ query: {} })
        expect(result.available).toBe(true)
        expect(result.health).toBe('healthy')
        expect(result.error).toBeNull()
        expect(result.notChecked).toEqual([])
        expect(result.scope).toEqual(snapshot.scope)
        expect(result.peers).toEqual([
            {
                nodeId: 'node-a',
                address: '10.0.0.1',
                local: true,
                isSelf: true,
                version: '1.4.0',
                replicas: 2,
                load: 0.75,
                link: null,
                lastSeenAt: null,
                latestHandshakeAt: null,
                stale: false,
                state: 'online',
            },
            {
                nodeId: 'node-b',
                address: '10.0.0.2',
                local: false,
                isSelf: false,
                version: null,
                replicas: 1,
                load: 0.4,
                link: 'relay',
                lastSeenAt: '2026-12-08T09:59:00.000Z',
                latestHandshakeAt: '2026-12-08T09:58:00.000Z',
                stale: false,
                state: 'online',
            },
            {
                nodeId: 'node-c',
                address: null,
                local: false,
                isSelf: false,
                version: null,
                replicas: 0,
                load: null,
                link: 'passive',
                lastSeenAt: '2026-12-08T09:40:00.000Z',
                latestHandshakeAt: null,
                stale: true,
                state: 'stale',
            },
            {
                nodeId: 'node-d',
                address: '10.0.0.4',
                local: false,
                isSelf: false,
                version: '1.4.0',
                replicas: 0,
                load: null,
                link: null,
                lastSeenAt: null,
                latestHandshakeAt: null,
                stale: false,
                state: 'unknown',
            },
            {
                nodeId: 'node-e',
                address: '10.0.0.5',
                local: false,
                isSelf: false,
                version: '1.4.0',
                replicas: 0,
                load: null,
                link: 'direct',
                lastSeenAt: '2026-12-08T09:59:00.000Z',
                latestHandshakeAt: null,
                stale: false,
                state: 'offline',
            },
        ])
    })

    it('lists the peers and marks links not checked when the ingress read fails', async () => {
        const { service } = makeService({
            getIngress: () => Effect.fail(new Error('ingress down')),
        })

        const result = await Effect.runPromise(service.peers({}))

        expect(result.notChecked).toEqual(['links'])
        expect(result.health).toBeNull()
        // This node is still online (it answered); the others have no link to judge.
        expect(
            result.peers.find((peer) => peer.nodeId === 'node-a')
        ).toMatchObject({ state: 'online', link: null })
        expect(
            result.peers.find((peer) => peer.nodeId === 'node-b')
        ).toMatchObject({ state: 'unknown', link: null, stale: false })
    })

    it('fails with MeshViewUnavailable when the agent answers not available', async () => {
        const { service } = makeService({
            membershipSnapshot: () =>
                Effect.succeed({
                    generatedAt: OBSERVED_AT,
                    nodes: [],
                    replicas: [],
                    available: false,
                    error: 'The agent is unreachable',
                }),
        })

        const exit = await Effect.runPromiseExit(service.peers({}))

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(MeshViewUnavailable)
            expect(error).toMatchObject({
                _tag: 'MeshViewUnavailable',
                kind: 'dependency_missing',
                detail: 'The agent is unreachable',
            })
            expect((error as MeshViewUnavailable).publicMessage()).toContain(
                'The mesh agent did not answer'
            )
        }
    })

    it('reports this node, its overlay admission and the ingress mesh slice', async () => {
        const { service } = makeService()

        const result = await Effect.runPromise(service.local())

        expect(result).toEqual({
            node: localNode,
            overlay: overlayAdmission,
            mesh: {
                available: true,
                health: 'healthy',
                interfaceUp: true,
                address: '10.0.0.1',
                listenPort: 51_820,
                lastGossipAt: '2026-12-08T09:59:30.000Z',
                lastError: null,
            },
            meshError: null,
        })
    })

    it('leaves the mesh slice null and names the failure when the ingress read fails', async () => {
        const { service } = makeService({
            getIngress: () => Effect.fail(new Error('ingress down')),
        })

        const result = await Effect.runPromise(service.local())

        expect(result.mesh).toBeNull()
        expect(result.meshError).toBe('ingress down')
    })

    it('forwards topology frames through the mapper', async () => {
        const { service, fleet } = makeService()

        const stream = await Effect.runPromise(
            service.topologyStream({ nodeIds: ['node-a'] })
        )
        const frames = Array.from(
            await Effect.runPromise(Stream.runCollect(stream))
        )

        expect(fleet.streamTopology).toHaveBeenCalledWith({
            query: { nodeIds: ['node-a'] },
        })
        expect(frames).toHaveLength(1)
        expect(frames[0]?.generatedAt).toBe(OBSERVED_AT)
        expect(frames[0]?.available).toBe(true)
        expect(frames[0]?.nodes[0]).toEqual({
            nodeId: 'node-a',
            address: '10.0.0.1',
            local: true,
            isSelf: true,
            version: '1.4.0',
            replicas: 2,
            load: 0.75,
        })
        expect(frames[0]?.replicas).toHaveLength(3)
    })

    it('treats an omitted topology availability as available and an explicit false as unavailable', async () => {
        // An older fleet that predates `available`: the field is absent, and the nodes it
        // did send prove the agent answered.
        const unreported: NodeAgentSnapshot = {
            generatedAt: snapshot.generatedAt,
            nodes: snapshot.nodes,
            replicas: snapshot.replicas,
            error: snapshot.error,
            scope: snapshot.scope,
        }
        const omitting = makeService({
            streamTopology: () => Effect.succeed(observableOf(unreported)),
        })

        const omittingStream = await Effect.runPromise(
            omitting.service.topologyStream({})
        )
        const reported = Array.from(
            await Effect.runPromise(Stream.runCollect(omittingStream))
        )[0]
        expect(reported?.available).toBe(true)

        const explicit = makeService({
            streamTopology: () =>
                Effect.succeed(
                    observableOf({
                        ...snapshot,
                        available: false,
                        error: 'The agent is unreachable',
                    })
                ),
        })

        const explicitStream = await Effect.runPromise(
            explicit.service.topologyStream({})
        )
        const degraded = Array.from(
            await Effect.runPromise(Stream.runCollect(explicitStream))
        )[0]
        expect(degraded?.available).toBe(false)
        expect(degraded?.error).toBe('The agent is unreachable')
    })

    it('forwards a lookup body and returns the fleet answer unchanged', async () => {
        const answer: NodeAgentLookupResult = {
            found: true,
            replica: {
                service: 'runtime',
                replicaId: 'r1',
                nodeId: 'node-a',
                load: 0.2,
                keys: ['session-1'],
            },
            reason: 'key-holder',
        }
        const { service, fleet } = makeService({
            lookupResource: () => Effect.succeed(answer),
        })

        await expect(
            Effect.runPromise(service.lookup({ service: 'runtime', key: 'c1' }))
        ).resolves.toBe(answer)
        expect(fleet.lookupResource).toHaveBeenCalledWith({
            service: 'runtime',
            key: 'c1',
        })
    })
})
