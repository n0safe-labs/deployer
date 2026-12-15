import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { AgentInfo, MeshRosterView } from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import { AgentStore } from '../../../../local/agent-store/agent-store'
import {
    MESH_REVOKED_SECRET,
    OVERLAY_SELF_SECRET,
} from '../../../../network/overlay/overlay'
import { NodeLabels } from '../../../node/services/node-labels/node-labels.service'
import { verifyCheckpoint } from '../../rules/roster-checkpoint/roster-checkpoint'
import { nextStamp } from '../../rules/roster-clock/roster-clock'
import {
    meshFixture,
    replicaRecord,
    LEASE_SECRET,
} from '../../testing/mesh.fixtures'
import { MeshDirectory } from '../directory/directory.service'
import { NodeAgents } from '../node-agents/node-agents.service'
import { PendingSeeds } from '../pending-seeds.service'
import { RosterCheckpoints } from '../roster-checkpoints.service'
import { SettingSigner } from '../setting-signer.service'

import { RosterGossip } from './roster-gossip.service'

import type { ClientContext, ClientLink } from '@orpc/client'

type Link = ClientLink<ClientContext>

/** A link that delivers an exchange to another agent, as the websocket would. */
const linkInto = (mesh: ReturnType<typeof meshFixture>): Link => ({
    call: (_path, input) =>
        mesh.run(new RosterGossip.live().exchange(input as MeshRosterView)),
})

/** The same, for two fixtures that name each other's address before both exist. */
const lazyLinkInto = (mesh: () => ReturnType<typeof meshFixture>): Link => ({
    call: (_path, input) =>
        mesh().run(new RosterGossip.live().exchange(input as MeshRosterView)),
})

const runtime = (replicaId: string, nodeId: string, overrides = {}) =>
    replicaRecord({ service: 'runtime', replicaId, nodeId, ...overrides })
const resolve = (mesh: ReturnType<typeof meshFixture>, service = 'runtime') =>
    mesh.settle(new MeshDirectory.live().resolve({ service }))
const knownNodes = async (mesh: ReturnType<typeof meshFixture>) =>
    (
        await mesh.run(Effect.flatMap(NodeAgents, (agents) => agents.known()))
    ).map((agent) => agent.nodeId)

const readSetting = (mesh: ReturnType<typeof meshFixture>, key: string) =>
    mesh.run(Effect.flatMap(AgentStore, (store) => store.setting(key)))

/**
 * Writes a setting the way a node's own API does: stamped with the given clock and signed with the node's key (F-01).
 * A spec that needs an older value than the node already holds passes the stamp it wants; production uses the HLC.
 */
const publish = (
    mesh: ReturnType<typeof meshFixture>,
    key: string,
    value: string,
    updatedAt: number
) => mesh.signedSetting(key, value, { updatedAt })

describe('RosterGossip', () => {
    it('reports when it last heard from a member, and never invents a time for one it was only told about', async () => {
        const b = meshFixture({
            nodeId: 'B',
            now: 1_000,
            advertise: 'ws://b',
            nodes: {
                C: {
                    call: () => Promise.reject(new Error('not used')),
                },
            },
        })
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            addresses: { 'ws://b': linkInto(b) },
        })

        await a.run(new RosterGossip.live().seed('ws://b'))

        // Ask A for its own view: D is the sender of this exchange, not an agent A knows.
        const view = await a.run(
            new RosterGossip.live().exchange({
                from: {
                    nodeId: 'D',
                    address: 'ws://d',
                    overlay: null,
                    labels: {},
                    signingKey: '',
                    freshLinks: [],
                },
                replicas: [],
                agents: [],
                settings: [],
                blocks: [],
                joinTokenRejections: [],
                credentialEpoch: 0,
            })
        )

        expect(
            view.agents.find((agent) => agent.nodeId === 'B')?.lastSeenAt
        ).toBe(1_000)
        // C was learned through B's view; B never proved it answered, so there is no timestamp.
        expect(
            view.agents.find((agent) => agent.nodeId === 'C')?.lastSeenAt
        ).toBeUndefined()
    })

    it('replicates settings to a peer, newest stamp wins', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        const a = meshFixture({
            nodeId: 'A',
            addresses: { 'ws://b': linkInto(b) },
        })

        await publish(a, 'node.doors', '{"v":1}', 1_000)
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":1}')

        // An older stamp must not overwrite the newer local one.
        await publish(b, 'node.doors', '{"v":2}', 2_000)
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":2}')

        // A newer one does, in either direction.
        await publish(a, 'node.doors', '{"v":3}', 3_000)
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":3}')
    })

    it('refuses an unsigned setting and says who sent it (F-01)', async () => {
        const warn = vi.spyOn(nodeAgentLog, 'warn').mockImplementation(() => {
            /* empty */
        })
        try {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            const a = meshFixture({
                nodeId: 'A',
                addresses: { 'ws://b': linkInto(b) },
            })
            // A row written straight into the store has no writer and no signature: exactly what a pre-signing peer
            // would gossip, and what a member rewriting its own store would look like.
            await a.run(
                Effect.flatMap(AgentStore, (store) =>
                    store.putSetting('ingress.lanes', '{"v":1}', 1_000)
                )
            )

            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(await readSetting(b, 'ingress.lanes')).toBeUndefined()
            expect(warn.mock.calls.flat().join('\n')).toContain(
                'refused setting ingress.lanes'
            )
            expect(warn.mock.calls.flat().join('\n')).toContain(
                'carries no writer or signature'
            )
        } finally {
            warn.mockRestore()
        }
    })

    it('rejects a setting tampered with after signing (F-01)', async () => {
        const warn = vi.spyOn(nodeAgentLog, 'warn').mockImplementation(() => {
            /* empty */
        })
        try {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            const a = meshFixture({
                nodeId: 'A',
                addresses: { 'ws://b': linkInto(b) },
            })
            const signed = await publish(a, 'dns.records', '{"v":1}', 1_000)
            // Same writer, same stamp, same signature, different value: the signature covers the value.
            await a.run(
                Effect.flatMap(AgentStore, (store) =>
                    store.putSetting(
                        'dns.records',
                        '{"v":9}',
                        signed.updatedAt,
                        signed.writer,
                        signed.signature,
                        signed.counter,
                        signed.revision
                    )
                )
            )

            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(await readSetting(b, 'dns.records')).toBeUndefined()
            expect(warn.mock.calls.flat().join('\n')).toContain(
                'the signature does not hold for the writer'
            )
        } finally {
            warn.mockRestore()
        }
    })

    it('ignores a replayed older signed value (F-01)', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        const a = meshFixture({
            nodeId: 'A',
            addresses: { 'ws://b': linkInto(b) },
        })
        await publish(a, 'node.doors', '{"v":1}', 1_000)
        await publish(b, 'node.doors', '{"v":2}', 2_000)

        // A still holds the older value and re-sends it: B keeps the newer one it already signed.
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":2}')

        // And the newer value reaches A on the same exchange.
        expect(await readSetting(a, 'node.doors')).toBe('{"v":2}')
    })

    it('publishes the key it signs with, and a peer keeps it (F-01)', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            addresses: { 'ws://b': linkInto(b) },
        })
        const key = await a.run(
            Effect.flatMap(SettingSigner, (signer) => signer.publicKey())
        )

        await a.run(new RosterGossip.live().seed('ws://b'))

        expect(key).toContain('BEGIN PUBLIC KEY')
        // B learned A's key from A's own entry, and will verify A's settings against exactly this one.
        expect(
            await b.run(
                Effect.flatMap(NodeAgents, (agents) => agents.signingKeyOf('A'))
            )
        ).toBe(key)
    })

    it('converges concurrent writers to one value, whatever the gossip order (NET-049)', async () => {
        const converge = async (order: 'a-first' | 'b-first') => {
            const b: ReturnType<typeof meshFixture> = meshFixture({
                nodeId: 'B',
                now: 1_000,
                advertise: 'ws://b',
                addresses: { 'ws://a': lazyLinkInto(() => a) },
            })
            const a: ReturnType<typeof meshFixture> = meshFixture({
                nodeId: 'A',
                now: 1_000,
                advertise: 'ws://a',
                addresses: { 'ws://b': lazyLinkInto(() => b) },
            })
            // The same revision and millisecond on both nodes: only the writer id can break the tie, and every
            // member must break it the same way.
            await a.signedSetting('ingress.lanes', '{"from":"A"}', {
                updatedAt: 1_000,
                counter: 0,
                revision: 1,
            })
            await b.signedSetting('ingress.lanes', '{"from":"B"}', {
                updatedAt: 1_000,
                counter: 0,
                revision: 1,
            })

            if (order === 'a-first') {
                await a.run(new RosterGossip.live().seed('ws://b'))
                await b.run(new RosterGossip.live().seed('ws://a'))
            } else {
                await b.run(new RosterGossip.live().seed('ws://a'))
                await a.run(new RosterGossip.live().seed('ws://b'))
            }

            return [
                await readSetting(a, 'ingress.lanes'),
                await readSetting(b, 'ingress.lanes'),
            ]
        }

        expect(await converge('a-first')).toEqual([
            '{"from":"B"}',
            '{"from":"B"}',
        ])
        expect(await converge('b-first')).toEqual([
            '{"from":"B"}',
            '{"from":"B"}',
        ])
    })

    it('refuses a setting from a member with no capability for its prefix (IDEA-004)', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        const a = meshFixture({
            nodeId: 'A',
            addresses: { 'ws://b': linkInto(b) },
        })
        // B's policy grants nothing to A, so A's `node.doors` write must not land on B.
        await b.run(
            Effect.flatMap(AgentStore, (store) =>
                store.putSetting(
                    'roster.authority',
                    JSON.stringify({
                        version: 1,
                        capabilities: { B: ['settings:node'] },
                        quorum: { revoke: 1 },
                    }),
                    1_000
                )
            )
        )
        await publish(a, 'node.doors', '{"v":1}', 2_000)

        await a.run(new RosterGossip.live().seed('ws://b'))

        expect(await readSetting(b, 'node.doors')).toBeUndefined()
    })

    it('keeps credential-bearing settings off the gossip channel when secrets are local (NET-007)', async () => {
        const previous = process.env.MESH_ROSTER_SECRETS
        process.env.MESH_ROSTER_SECRETS = 'local'
        try {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            const a = meshFixture({
                nodeId: 'A',
                addresses: { 'ws://b': linkInto(b) },
            })
            await publish(
                a,
                'edge.cloudflare-tunnel',
                '{"token":"secret"}',
                1_000
            )
            await publish(a, 'node.doors', '{"v":1}', 1_000)

            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(
                await readSetting(b, 'edge.cloudflare-tunnel')
            ).toBeUndefined()
            expect(await readSetting(b, 'node.doors')).toBe('{"v":1}')
        } finally {
            if (previous === undefined) delete process.env.MESH_ROSTER_SECRETS
            else process.env.MESH_ROSTER_SECRETS = previous
        }
    })

    it('teaches both sides in one exchange: the replicas and the agents each one knows', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        await b.seed(runtime('runtime-b', 'B'))
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            addresses: { 'ws://b': linkInto(b) },
        })
        await a.seed(runtime('runtime-a', 'A'))

        await a.run(new RosterGossip.live().seed('ws://b'))

        expect(await resolve(a)).toMatchObject({
            value: { replica: { replicaId: 'runtime-a' } },
        })
        expect(
            (await a.run(new MeshDirectory.live().snapshot()))
                .map((record) => record.replicaId)
                .sort()
        ).toEqual(['runtime-a', 'runtime-b'])
        expect(
            (await b.run(new MeshDirectory.live().snapshot()))
                .map((record) => record.replicaId)
                .sort()
        ).toEqual(['runtime-a', 'runtime-b'])
        expect(await knownNodes(a)).toEqual(['B'])
        expect(await knownNodes(b)).toEqual(['A'])
    })

    it('reports whether a seed answered and whether it taught the agent anything', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        const a = meshFixture({
            nodeId: 'A',
            addresses: { 'ws://b': linkInto(b) },
        })

        expect(await a.run(new RosterGossip.live().seed('ws://b'))).toEqual({
            reached: true,
            learned: true,
        })
        expect(await a.run(new RosterGossip.live().seed('ws://b'))).toEqual({
            reached: true,
            learned: false,
        })
        expect(
            await a.run(new RosterGossip.live().seed('ws://nobody'))
        ).toEqual({ reached: false, learned: false })
    })

    it('finds the whole mesh through one seed', async () => {
        const c = meshFixture({ nodeId: 'C', advertise: 'ws://c' })
        await c.seed(runtime('runtime-c', 'C'))
        const b = meshFixture({
            nodeId: 'B',
            advertise: 'ws://b',
            addresses: { 'ws://c': linkInto(c) },
        })
        await b.run(new RosterGossip.live().seed('ws://c'))
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            addresses: { 'ws://b': linkInto(b), 'ws://c': linkInto(c) },
        })

        await a.run(new RosterGossip.live().seed('ws://b'))
        await a.run(new RosterGossip.live().round())

        expect((await knownNodes(a)).sort()).toEqual(['B', 'C'])
        expect(await resolve(a)).toMatchObject({
            value: { replica: { replicaId: 'runtime-c', nodeId: 'C' } },
        })
    })

    it('never lets a peer overwrite a replica of its own node', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        await b.seed(
            runtime('runtime-a', 'A', { generation: 9, keys: ['stale'] })
        )
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            addresses: { 'ws://b': linkInto(b) },
        })
        await a.seed(
            runtime('runtime-a', 'A', { generation: 2, keys: ['fresh'] })
        )

        await a.run(new RosterGossip.live().seed('ws://b'))

        const own = (await a.run(new MeshDirectory.live().snapshot())).find(
            (record) => record.replicaId === 'runtime-a'
        )
        expect(own).toMatchObject({ generation: 2, keys: ['fresh'] })
    })

    it('ignores expired replicas a peer still carries', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        await b.seed(runtime('runtime-b', 'B', { expiresAt: 11_000 }))
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            now: 20_000,
            addresses: { 'ws://b': linkInto(b) },
        })

        await a.run(new RosterGossip.live().seed('ws://b'))

        expect(await a.run(new MeshDirectory.live().snapshot())).toEqual([])
    })

    it('skips a peer whose exchange outlives the call timeout, and warns once a minute rather than every round', async () => {
        const warn = vi
            .spyOn(nodeAgentLog, 'warn')
            .mockImplementation(() => undefined)
        const hung: Link = {
            call: vi.fn(() => new Promise<never>(() => undefined)),
        }
        const a = meshFixture({
            nodeId: 'A',
            nodes: { Q: hung },
            gossip: { callTimeoutMs: 10 },
        })

        expect(await a.run(new RosterGossip.live().round())).toBe(0)
        expect(await a.run(new RosterGossip.live().round())).toBe(0)

        expect(
            warn.mock.calls.filter(([message]) =>
                message.includes('gossip with Q')
            )
        ).toHaveLength(1)
        warn.mockRestore()
    })

    it('keeps going when one peer does not answer', async () => {
        const dead: Link = {
            call: vi.fn().mockRejectedValue(new Error('unreachable')),
        }
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
        await b.seed(runtime('runtime-b', 'B'))
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            nodes: { Z: dead, B: linkInto(b) },
        })

        const changed = await a.run(new RosterGossip.live().round())

        expect(changed).toBe(1)
        expect(await resolve(a)).toMatchObject({
            value: { replica: { replicaId: 'runtime-b' } },
        })
    })

    describe('overlays', () => {
        const overlay = {
            wireguardKey: 'k',
            meshAddress: '10.88.1.2',
            endpoint: 'a:51820',
            listenPort: 51_820,
        }
        /** An empty exchange sent to `mesh`, as a peer that knows nobody would: what it answers is its whole view. */
        const view = (mesh: ReturnType<typeof meshFixture>, nodeId: string) =>
            mesh.run(
                new RosterGossip.live().exchange({
                    from: {
                        nodeId,
                        address: `ws://${nodeId.toLowerCase()}`,
                        overlay: null,
                        labels: {},
                        signingKey: '',
                        freshLinks: [],
                    },
                    replicas: [],
                    agents: [],
                    settings: [],
                    blocks: [],
                    joinTokenRejections: [],
                    credentialEpoch: 0,
                })
            )
        const knownWithOverlay = async (mesh: ReturnType<typeof meshFixture>) =>
            (
                await mesh.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.known())
                )
            ).map(({ nodeId, address, overlay: own, labels }) => ({
                nodeId,
                address,
                overlay: own,
                labels,
            }))

        it('advertises the overlay it stored, in its own entry and in the agents it lists', async () => {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://B' })
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                nodes: { B: linkInto(b) },
            })
            await Effect.runPromise(
                a.store.putSecret(OVERLAY_SELF_SECRET, JSON.stringify(overlay))
            )

            const advertised = await view(a, 'A')

            expect(advertised.from).toEqual({
                nodeId: 'A',
                address: 'ws://a',
                overlay,
                labels: {},
                signingKey: expect.stringContaining('BEGIN PUBLIC KEY'),
                freshLinks: [],
                admission: undefined,
            })
            expect(advertised.agents).toContainEqual({
                nodeId: 'A',
                address: 'ws://a',
                overlay,
                labels: {},
                signingKey: expect.stringContaining('BEGIN PUBLIC KEY'),
                freshLinks: [],
                admission: undefined,
                lastSeenAt: 1_000,
            })
            expect(advertised.agents).toContainEqual({
                nodeId: 'B',
                address: 'ws://B',
                overlay: null,
                labels: {},
                signingKey: '',
                freshLinks: [],
                admission: undefined,
            })
        })

        it("teaches a peer the agent with its overlay, and reads the peer's overlay back", async () => {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                nodes: { B: linkInto(b) },
                overlays: { B: overlay },
            })
            await Effect.runPromise(
                a.store.putSecret(OVERLAY_SELF_SECRET, JSON.stringify(overlay))
            )

            // The fixture's `overlays` is what this agent already knows of its peer; the store is what it advertises of itself.
            expect((await view(a, 'A')).agents).toContainEqual({
                nodeId: 'B',
                address: 'ws://B',
                overlay,
                labels: {},
                signingKey: '',
                freshLinks: [],
            })

            await a.run(new RosterGossip.live().round())

            expect(await knownWithOverlay(b)).toEqual([
                { nodeId: 'A', address: 'ws://a', overlay, labels: {} },
            ])
        })

        it('advertises no overlay when the stored one is malformed, and gossips anyway', async () => {
            const a = meshFixture({ nodeId: 'A', advertise: 'ws://a' })
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                addresses: { 'ws://a': linkInto(a) },
            })
            await Effect.runPromise(
                a.store.putSecret(OVERLAY_SELF_SECRET, '{not-json')
            )

            expect((await view(a, 'A')).from.overlay).toBeNull()
            expect(await b.run(new RosterGossip.live().seed('ws://a'))).toEqual(
                { reached: true, learned: true }
            )
            expect(await knownWithOverlay(b)).toEqual([
                { nodeId: 'A', address: 'ws://a', overlay: null, labels: {} },
            ])
        })

        it('gossips with peers that have no overlay at all', async () => {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            await b.seed(runtime('runtime-b', 'B'))
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(b) },
            })

            expect(await a.run(new RosterGossip.live().seed('ws://b'))).toEqual(
                { reached: true, learned: true }
            )
            expect(await knownWithOverlay(a)).toEqual([
                { nodeId: 'B', address: 'ws://b', overlay: null, labels: {} },
            ])
            expect(await knownWithOverlay(b)).toEqual([
                { nodeId: 'A', address: 'ws://a', overlay: null, labels: {} },
            ])
            expect(await resolve(a)).toMatchObject({
                value: { replica: { replicaId: 'runtime-b' } },
            })
        })
    })

    describe('labels', () => {
        const probe = (mesh: ReturnType<typeof meshFixture>, nodeId: string) =>
            mesh.run(
                new RosterGossip.live().exchange({
                    from: {
                        nodeId,
                        address: `ws://${nodeId.toLowerCase()}`,
                        overlay: null,
                        labels: {},
                        signingKey: '',
                        freshLinks: [],
                    },
                    replicas: [],
                    agents: [],
                    settings: [],
                    blocks: [],
                    joinTokenRejections: [],
                    credentialEpoch: 0,
                })
            )

        it("publishes the node's own labels in its view, and teaches them to a peer", async () => {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            await b.run(
                Effect.flatMap(NodeLabels, (labels) =>
                    labels.merge({ 'deployer.node-id': 'node-platform' })
                )
            )
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(b) },
            })

            // A probe that names the agent itself is not learned as a new node: only `from` is under assertion here.
            expect((await probe(b, 'B')).from.labels).toEqual({
                'deployer.node-id': 'node-platform',
            })

            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(await knownNodes(a)).toEqual(['B'])
            expect(
                await a.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.known())
                )
            ).toMatchObject([
                {
                    nodeId: 'B',
                    labels: { 'deployer.node-id': 'node-platform' },
                },
            ])
        })
    })

    describe('blocked nodes', () => {
        const selfView = (
            mesh: ReturnType<typeof meshFixture>,
            nodeId: string
        ) =>
            mesh.run(
                new RosterGossip.live().exchange({
                    from: {
                        nodeId,
                        address: `ws://${nodeId.toLowerCase()}`,
                        overlay: null,
                        labels: {},
                        signingKey: '',
                        freshLinks: [],
                    },
                    replicas: [],
                    agents: [],
                    settings: [],
                    blocks: [],
                    joinTokenRejections: [],
                    credentialEpoch: 0,
                })
            )

        it('absorbs nothing from a blocked node, omits it from the view, and takes it back on unblock', async () => {
            const b = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            await b.seed(runtime('runtime-b', 'B'))
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(b) },
            })

            // Revocation is per node, not per join token: B keeps gossiping with a valid credential, and nothing of it lands.
            await Effect.runPromise(a.store.blockNode('B'))
            expect(await a.run(new RosterGossip.live().seed('ws://b'))).toEqual(
                { reached: true, learned: false }
            )
            expect(await knownNodes(a)).toEqual([])
            expect(await a.run(new MeshDirectory.live().snapshot())).toEqual([])
            expect(
                (await selfView(a, 'A')).agents.map((agent) => agent.nodeId)
            ).toEqual(['A'])

            await Effect.runPromise(a.store.unblockNode('B'))
            await a.run(
                Effect.flatMap(NodeAgents, (agents) => agents.forget('B'))
            )
            expect(await a.run(new RosterGossip.live().seed('ws://b'))).toEqual(
                { reached: true, learned: true }
            )
            expect(await knownNodes(a)).toEqual(['B'])
            expect(await resolve(a)).toMatchObject({
                value: { replica: { replicaId: 'runtime-b' } },
            })
        })

        it('does not let a blocked node teach this agent the nodes it knows', async () => {
            const c = meshFixture({ nodeId: 'C', advertise: 'ws://c' })
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                addresses: { 'ws://c': linkInto(c) },
            })
            await b.run(new RosterGossip.live().seed('ws://c'))
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(b) },
            })
            await Effect.runPromise(a.store.blockNode('B'))

            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(await knownNodes(a)).toEqual([])
        })

        const blockedOf = (mesh: ReturnType<typeof meshFixture>) =>
            mesh.run(
                Effect.flatMap(AgentStore, (store) => store.blockedNodes())
            )

        it('propagates a block to every member, and the unblock that is newer than it', async () => {
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                now: 1_000,
            })
            const c = meshFixture({
                nodeId: 'C',
                advertise: 'ws://c',
                addresses: { 'ws://a': linkInto(a) },
            })
            await Effect.runPromise(a.store.blockNode('B', 'A'))

            // C is never told by an operator: A's view carries the entry and C applies it.
            await c.run(new RosterGossip.live().seed('ws://a'))
            expect(await blockedOf(c)).toEqual(['B'])
            expect(
                (await selfView(c, 'C')).blocks.map((entry) => ({
                    nodeId: entry.nodeId,
                    blocked: entry.blocked,
                }))
            ).toEqual([{ nodeId: 'B', blocked: true }])

            // The tombstone is a newer entry for the same node, so it wins on C without anybody deleting history.
            a.clock.now = 2_000
            await Effect.runPromise(a.store.unblockNode('B', 'A'))
            await c.run(new RosterGossip.live().seed('ws://a'))
            expect(await blockedOf(c)).toEqual([])
        })

        it('marks itself revoked from the replicated block and clears the flag on unblock (NET-062)', async () => {
            const a = meshFixture({ nodeId: 'A', advertise: 'ws://a' })
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                addresses: { 'ws://a': linkInto(a) },
            })
            await Effect.runPromise(a.store.blockNode('B', 'A'))

            await b.run(new RosterGossip.live().seed('ws://a'))

            expect(
                await b.run(
                    Effect.flatMap(AgentStore, (store) =>
                        store.secret(MESH_REVOKED_SECRET)
                    )
                )
            ).toBeDefined()

            // The unblock is a newer entry for the same node: it lifts the flag, and the next overlay pass may converge.
            a.clock.now = 2_000
            await Effect.runPromise(a.store.unblockNode('B', 'A'))
            await b.run(new RosterGossip.live().seed('ws://a'))
            expect(
                await b.run(
                    Effect.flatMap(AgentStore, (store) =>
                        store.secret(MESH_REVOKED_SECRET)
                    )
                )
            ).toBeUndefined()
        })

        it('refuses a block from a member that holds no revoke capability (IDEA-004)', async () => {
            const a = meshFixture({ nodeId: 'A', advertise: 'ws://a' })
            const c = meshFixture({
                nodeId: 'C',
                advertise: 'ws://c',
                addresses: { 'ws://a': linkInto(a) },
            })
            await c.run(
                Effect.flatMap(AgentStore, (store) =>
                    store.putSetting(
                        'roster.authority',
                        JSON.stringify({
                            version: 1,
                            capabilities: {
                                C: ['settings:node'],
                                A: ['settings:node'],
                            },
                            quorum: { revoke: 1 },
                        }),
                        1_000
                    )
                )
            )
            // A can block locally even without the capability; it is C's own policy that refuses to apply it.
            await Effect.runPromise(a.store.blockNode('B', 'A'))

            await c.run(new RosterGossip.live().seed('ws://a'))

            expect(await blockedOf(c)).toEqual([])
        })

        it('answers a blocked member with nothing but its own block, and takes it back on unblock', async () => {
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                now: 1_000,
            })
            await a.seed(runtime('runtime-a', 'A'))
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                addresses: { 'ws://a': linkInto(a) },
            })
            await Effect.runPromise(a.store.blockNode('B', 'A'))

            // The seed answers, so B is not "unreachable": it is cut off. It gets no replica, no other agent and no
            // setting — only the entry that says it is blocked, which is what makes it fence itself off.
            expect(await b.run(new RosterGossip.live().seed('ws://a'))).toEqual(
                { reached: true, learned: true }
            )
            expect(await b.run(new MeshDirectory.live().snapshot())).toEqual([])
            expect(await blockedOf(b)).toEqual(['B'])
            expect(await resolve(b)).toMatchObject({
                error: { _tag: 'MeshNoReplica' },
            })

            // The unblock is a newer entry on the same channel, so a retry gets back in without an operator touching B.
            a.clock.now = 2_000
            await Effect.runPromise(a.store.unblockNode('B', 'A'))
            expect(await b.run(new RosterGossip.live().seed('ws://a'))).toEqual(
                { reached: true, learned: false }
            )
            expect(await resolve(b)).toMatchObject({
                value: { replica: { replicaId: 'runtime-a', nodeId: 'A' } },
            })
        })
    })

    describe('gossip fan-out', () => {
        /** One recording fake transport per node: each round's calls land in `calls`, in the order they were made. */
        const recordingNodes = (nodeIds: readonly string[]) => {
            const calls: string[] = []
            const nodes: Record<string, Link> = {}
            for (const nodeId of nodeIds) {
                nodes[nodeId] = {
                    call: () => {
                        calls.push(nodeId)
                        return Promise.reject(new Error(`${nodeId} is offline`))
                    },
                }
            }
            return { calls, nodes }
        }

        it('exchanges with only `fanout` peers per round, rotating the window', async () => {
            const { calls, nodes } = recordingNodes(['B', 'C', 'D', 'E', 'F'])
            const a = meshFixture({ nodeId: 'A', nodes, gossip: { fanout: 2 } })

            await a.run(new RosterGossip.live().round())
            expect(calls).toEqual(['B', 'C'])

            calls.length = 0
            await a.run(new RosterGossip.live().round())
            expect(calls).toEqual(['D', 'E'])

            calls.length = 0
            await a.run(new RosterGossip.live().round())
            expect(calls).toEqual(['F', 'B'])

            // Three more rounds start at C, E and B: every peer has been reached.
            calls.length = 0
            for (let round = 0; round < 3; round += 1) {
                await a.run(new RosterGossip.live().round())
            }
            expect(new Set(calls)).toEqual(new Set(['B', 'C', 'D', 'E', 'F']))
        })

        it('keeps reaching every peer when the fan-out is zero, the old behaviour', async () => {
            const { calls, nodes } = recordingNodes(['B', 'C', 'D'])
            const a = meshFixture({ nodeId: 'A', nodes, gossip: { fanout: 0 } })

            await a.run(new RosterGossip.live().round())

            expect(calls).toEqual(['B', 'C', 'D'])
        })

        it('converges on a replica held by a non-neighbour in three rounds of one peer each', async () => {
            const c = meshFixture({ nodeId: 'C', advertise: 'ws://c' })
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                addresses: { 'ws://c': linkInto(c) },
            })
            await b.run(new RosterGossip.live().seed('ws://c'))
            // Registered only now, so B's own copy cannot be what teaches A: A has to reach C itself.
            await c.seed(runtime('runtime-c', 'C'))
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(b), 'ws://c': linkInto(c) },
                gossip: { fanout: 1 },
            })

            await a.run(new RosterGossip.live().seed('ws://b'))
            expect(
                (await a.run(new MeshDirectory.live().snapshot())).map(
                    (record) => record.replicaId
                )
            ).toEqual([])

            let rounds = 0
            while (
                (await a.run(new MeshDirectory.live().snapshot())).length ===
                    0 &&
                rounds < 3
            ) {
                await a.run(new RosterGossip.live().round())
                rounds += 1
            }

            expect(rounds).toBeGreaterThan(0)
            expect(rounds).toBeLessThanOrEqual(3)
            expect(await resolve(a)).toMatchObject({
                value: { replica: { replicaId: 'runtime-c', nodeId: 'C' } },
            })
            expect((await knownNodes(a)).sort()).toEqual(['B', 'C'])
        })
    })

    describe('roster TTL', () => {
        it('refreshes the last seen on every successful round, so an answering member outlives the TTL', async () => {
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                now: 1_000,
            })
            const a = meshFixture({
                nodeId: 'A',
                now: 1_000,
                addresses: { 'ws://b': linkInto(b) },
                gossip: { agentTtlMs: 5_000 },
            })

            await a.run(new RosterGossip.live().seed('ws://b'))
            a.clock.now = 4_000
            await a.run(new RosterGossip.live().round())
            // 7 s after the seed but only 3 s after that round: B answered, so its TTL restarted.
            a.clock.now = 7_000
            await a.run(new RosterGossip.live().round())

            expect(await knownNodes(a)).toEqual(['B'])
            expect(
                await a.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.seenAt('B'))
                )
            ).toBe(7_000)
        })

        it('prunes a member that stops answering and never dials it again', async () => {
            const calls: string[] = []
            const a = meshFixture({
                nodeId: 'A',
                now: 1_000,
                gossip: { agentTtlMs: 5_000 },
                nodes: {
                    B: {
                        call: () => {
                            calls.push('B')
                            return Promise.reject(new Error('offline'))
                        },
                    },
                },
            })
            await Effect.runPromise(a.nodeAgents.touch('B', 1_000))

            await a.run(new RosterGossip.live().round())
            expect(calls).toEqual(['B'])

            a.clock.now = 10_000
            await a.run(new RosterGossip.live().round())

            expect(calls).toEqual(['B'])
            expect(await knownNodes(a)).toEqual([])
        })

        it('learns a node again after it was pruned, and reaches it from then on', async () => {
            const b = meshFixture({
                nodeId: 'B',
                advertise: 'ws://b',
                now: 1_000,
            })
            const a = meshFixture({
                nodeId: 'A',
                now: 1_000,
                addresses: { 'ws://b': linkInto(b) },
                gossip: { agentTtlMs: 5_000 },
            })
            await a.run(new RosterGossip.live().seed('ws://b'))
            a.clock.now = 10_000
            await a.run(new RosterGossip.live().round())
            expect(await knownNodes(a)).toEqual([])

            a.clock.now = 11_000
            await a.run(new RosterGossip.live().seed('ws://b'))

            expect(await knownNodes(a)).toEqual(['B'])
            expect(
                await a.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.seenAt('B'))
                )
            ).toBe(11_000)
        })
    })

    describe('alone first, then joined', () => {
        const replicaIds = async (mesh: ReturnType<typeof meshFixture>) =>
            (await mesh.run(new MeshDirectory.live().snapshot()))
                .map((record) => record.replicaId)
                .sort()

        it('serves two replicas of one node from memory, with no swarm and no peer at all', async () => {
            const a = meshFixture({ nodeId: 'A' })
            await a.seed(
                runtime('runtime-1', 'A', { load: 0.9 }),
                runtime('runtime-2', 'A', { load: 0.1, keys: ['stream-7'] })
            )

            expect(
                await a.settle(
                    new MeshDirectory.live().resolve({ service: 'runtime' })
                )
            ).toMatchObject({ value: { replica: { replicaId: 'runtime-2' } } })
            expect(
                await a.settle(
                    new MeshDirectory.live().resolve({
                        service: 'runtime',
                        key: 'stream-7',
                    })
                )
            ).toMatchObject({
                value: {
                    reason: 'key-holder',
                    replica: { replicaId: 'runtime-2' },
                },
            })
            expect(
                await a.settle(
                    new MeshDirectory.live().resolve({
                        service: 'runtime',
                        localOnly: true,
                        exclude: ['runtime-2'],
                    })
                )
            ).toMatchObject({
                value: { replica: { replicaId: 'runtime-1' } },
            })
            expect(await a.run(new RosterGossip.live().round())).toBe(0)
        })

        it('joins a swarm later and merges what it already holds with what the swarm knows, losing nothing', async () => {
            const swarm = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            await swarm.seed(runtime('runtime-b', 'B'))
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': linkInto(swarm) },
            })
            await a.seed(runtime('runtime-1', 'A'), runtime('runtime-2', 'A'))
            expect(await replicaIds(a)).toEqual(['runtime-1', 'runtime-2'])

            const joined = await a.run(new RosterGossip.live().join('ws://b'))

            expect(joined).toMatchObject({
                reached: true,
                learned: true,
                agents: [{ nodeId: 'B', address: 'ws://b' }],
            })
            expect(await replicaIds(a)).toEqual([
                'runtime-1',
                'runtime-2',
                'runtime-b',
            ])
            expect(await replicaIds(swarm)).toEqual([
                'runtime-1',
                'runtime-2',
                'runtime-b',
            ])
        })

        it('keeps a seed that was unreachable and retries it, so joining does not need the swarm to be up yet', async () => {
            const a = meshFixture({ nodeId: 'A' })

            const joined = await a.run(
                new RosterGossip.live().join('ws://swarm-not-up-yet')
            )

            expect(joined).toMatchObject({
                reached: false,
                learned: false,
                agents: [],
            })
            expect(
                await a.run(
                    Effect.flatMap(PendingSeeds, (seeds) => seeds.pending())
                )
            ).toEqual(['ws://swarm-not-up-yet'])
        })

        it('forgets a seed once it answered', async () => {
            const swarm = meshFixture({ nodeId: 'B', advertise: 'ws://b' })
            const a = meshFixture({
                nodeId: 'A',
                addresses: { 'ws://b': linkInto(swarm) },
            })

            await a.run(new RosterGossip.live().join('ws://b'))

            expect(
                await a.run(
                    Effect.flatMap(PendingSeeds, (seeds) => seeds.pending())
                )
            ).toEqual([])
        })
    })

    describe('credential rotation convergence', () => {
        const viewOf = (from: string, epoch: number): MeshRosterView => ({
            from: {
                nodeId: from,
                address: `ws://${from.toLowerCase()}`,
                overlay: null,
                labels: {},
                signingKey: '',
                freshLinks: [],
            },
            replicas: [],
            agents: [],
            settings: [],
            blocks: [],
            joinTokenRejections: [],
            credentialEpoch: epoch,
        })

        /** A peer that answers gossip with its view, its credential on `roster.credential`, and records the paths. */
        const peerWith = (
            from: string,
            epoch: number,
            rotation: { secret: string; validUntil: number; epoch: number }
        ) => {
            const calls: string[] = []
            const link: Link = {
                call: (path) => {
                    calls.push(path.join('.'))
                    return Promise.resolve(
                        path.join('.') === 'roster.credential'
                            ? rotation
                            : viewOf(from, epoch)
                    )
                },
            }
            return { link, calls }
        }

        it('fetches and adopts the credential of a peer whose epoch is ahead', async () => {
            const validUntil = Date.now() + 60_000
            const peer = peerWith('B', 5_000, {
                secret: 'rotated-secret',
                validUntil,
                epoch: 5_000,
            })
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': peer.link },
            })

            await a.run(new RosterGossip.live().exchange(viewOf('B', 5_000)))

            expect(peer.calls).toContain('roster.credential')
            expect(a.credential.current()).toBe('rotated-secret')
            expect(a.credential.previous()).toBe(LEASE_SECRET)
            expect(a.credential.epoch()).toBe(5_000)
            expect(a.credential.verify('rotated-secret')).toBe(true)
            expect(
                await a.run(
                    Effect.flatMap(AgentStore, (store) => store.credential())
                )
            ).toMatchObject({ secret: 'rotated-secret' })
        })

        it("does nothing when the peer's epoch is equal or behind", async () => {
            const peer = peerWith('B', 0, {
                secret: 'rotated-secret',
                validUntil: 1,
                epoch: 1,
            })
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': peer.link },
            })
            // The fixture's clock is 1 000, so this puts A's epoch there: one equal view and one behind must both no-op.
            await a.run(
                a.credential.rotateTo(
                    'local-secret',
                    Date.now() + 60_000,
                    Date.now()
                )
            )

            await a.run(new RosterGossip.live().exchange(viewOf('B', 1_000)))
            await a.run(new RosterGossip.live().exchange(viewOf('B', 999)))

            expect(peer.calls).toEqual([])
            expect(a.credential.current()).toBe('local-secret')
        })

        it('keeps gossiping when the credential fetch fails', async () => {
            const warn = vi
                .spyOn(nodeAgentLog, 'warn')
                .mockImplementation(() => undefined)
            const link: Link = {
                call: (path) =>
                    path.join('.') === 'roster.credential'
                        ? Promise.reject(new Error('unreachable'))
                        : Promise.resolve(viewOf('B', 5_000)),
            }
            const a = meshFixture({
                nodeId: 'A',
                advertise: 'ws://a',
                addresses: { 'ws://b': link },
            })

            const answered = await a.run(
                new RosterGossip.live().exchange(viewOf('B', 5_000))
            )

            expect(answered.from.nodeId).toBe('A')
            expect(a.credential.current()).toBe(LEASE_SECRET)
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('credential')
            )
            warn.mockRestore()
        })
    })
})

/**
 * NET-076: hybrid logical clocks and signed checkpoints.
 *
 * Everything here goes through the real gossip path (one agent's exchange delivered to another), so the merge, the
 * signature check and the checkpoint fence are exercised as they run in the mesh — not only as pure rules.
 */
describe('RosterGossip hybrid clocks and checkpoints (NET-076)', () => {
    const aInfo = (signingKey: string): AgentInfo => ({
        nodeId: 'A',
        address: 'ws://a',
        overlay: null,
        labels: {},
        signingKey,
        freshLinks: [],
    })

    /** A view from a node, with only the fields that matter for one case. */
    const rosterView = (
        from: AgentInfo,
        extra: Partial<MeshRosterView> = {}
    ): MeshRosterView => ({
        from,
        replicas: [],
        agents: [],
        settings: [],
        blocks: [],
        joinTokenRejections: [],
        credentialEpoch: 0,
        ...extra,
    })

    const publicKeyOf = (mesh: ReturnType<typeof meshFixture>) =>
        mesh.run(Effect.flatMap(SettingSigner, (signer) => signer.publicKey()))

    const latestCheckpoint = (mesh: ReturnType<typeof meshFixture>) =>
        mesh.run(Effect.flatMap(RosterCheckpoints, (store) => store.latest()))

    it('signs a checkpoint a joining node can verify, and it attests the settings it absorbed', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            now: 1_000,
            addresses: { 'ws://b': linkInto(b) },
        })
        await a.signedSetting('node.doors', '{"v":1}', { updatedAt: 500 })

        await a.run(new RosterGossip.live().seed('ws://b'))

        const checkpoint = await latestCheckpoint(b)
        // B absorbed A's view, then signed the state it converged on: the joiner's own checkpoint attests
        // the setting it took from A.
        expect(checkpoint?.signer).toBe('B')
        expect(checkpoint?.settings.map((setting) => setting.key)).toEqual([
            'node.doors',
        ])
        // The signature covers the whole body, and B's key is the one it publishes.
        expect(verifyCheckpoint(checkpoint, await publicKeyOf(b))).toEqual({
            ok: true,
        })
    })

    it('refuses a replayed setting older than the checkpoint it holds', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            now: 1_000,
            addresses: { 'ws://b': linkInto(b) },
        })
        await a.signedSetting('node.doors', '{"v":2}', { updatedAt: 4_000 })
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":2}')

        // A correctly signed but BACKDATED record: older than the stamp B's newest checkpoint attests.
        const backdated = await a.signSetting('node.doors', '{"v":1}', {
            updatedAt: 3_000,
        })
        await b.run(
            new RosterGossip.live().exchange(
                rosterView(aInfo(await publicKeyOf(a)), {
                    settings: [backdated],
                })
            )
        )

        expect(await readSetting(b, 'node.doors')).toBe('{"v":2}')
    })

    it('rejects a setting whose value was changed after it was signed (tamper)', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        const a = meshFixture({ nodeId: 'A', advertise: 'ws://a', now: 1_000 })
        await a.signedSetting('node.doors', '{"v":1}', { updatedAt: 500 })
        const genuine = await a.signSetting('node.doors', '{"v":9}', {
            updatedAt: 9_000,
        })

        await b.run(
            new RosterGossip.live().exchange(
                rosterView(aInfo(await publicKeyOf(a)), {
                    settings: [{ ...genuine, value: '{"v":"evil"}' }],
                })
            )
        )

        expect(await readSetting(b, 'node.doors')).toBeUndefined()
    })

    it('refuses a setting stamped further in the future than the skew bound', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        const a = meshFixture({ nodeId: 'A', advertise: 'ws://a', now: 1_000 })
        const ahead = await a.signSetting('node.doors', '{"v":1}', {
            updatedAt: 1_000 + 60 * 60_000,
        })

        await b.run(
            new RosterGossip.live().exchange(
                rosterView(aInfo(await publicKeyOf(a)), { settings: [ahead] })
            )
        )

        expect(await readSetting(b, 'node.doors')).toBeUndefined()
    })

    it('lets a node whose clock is behind still write above what it already holds (monotonic merge)', async () => {
        const b = meshFixture({ nodeId: 'B', advertise: 'ws://b', now: 1_000 })
        const a = meshFixture({
            nodeId: 'A',
            advertise: 'ws://a',
            now: 4_000,
            addresses: { 'ws://b': linkInto(b) },
        })
        await a.signedSetting('node.doors', '{"v":1}', { updatedAt: 4_000 })
        await a.run(new RosterGossip.live().seed('ws://b'))
        expect(await readSetting(b, 'node.doors')).toBe('{"v":1}')

        // B's wall clock is 3 s behind A's, but its write is stamped from the row it holds: same wall, next counter.
        const stamp = nextStamp(
            { wall: 4_000, counter: 0, nodeId: 'A' },
            1_000,
            'B'
        )
        expect(stamp).toEqual({ wall: 4_000, counter: 1, nodeId: 'B' })
        await b.signedSetting('node.doors', '{"v":2}', {
            updatedAt: stamp.wall,
            counter: stamp.counter,
        })

        // B answers A's exchange with its own view, as the websocket would.
        const bView = await b.run(
            new RosterGossip.live().exchange(
                rosterView({
                    nodeId: 'Z',
                    address: 'ws://z',
                    overlay: null,
                    labels: {},
                    signingKey: '',
                    freshLinks: [],
                })
            )
        )
        await a.run(new RosterGossip.live().exchange(bView))

        expect(await readSetting(a, 'node.doors')).toBe('{"v":2}')
    })

    it('drops an expired operator admission on ingest, exactly like a revoked member', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, advertise: 'ws://b' })
        await b.run(
            Effect.flatMap(AgentStore, (store) =>
                store.putAdmission({
                    nodeId: 'B',
                    kind: 'operator',
                    scope: ['mesh'],
                    issuedAt: 0,
                    expiresAt: 500,
                    issuer: 'A',
                })
            )
        )
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            addresses: { 'ws://b': linkInto(b) },
        })

        await a.run(new RosterGossip.live().seed('ws://b'))

        // The guest's own view arrived, and every member refused it on the deadline it carries.
        expect(await knownNodes(a)).toEqual([])
    })

    it('publishes a live operator admission with its scope, and derives the expiry in the audit', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, advertise: 'ws://b' })
        await b.run(
            Effect.flatMap(AgentStore, (store) =>
                store.putAdmission({
                    nodeId: 'B',
                    kind: 'operator',
                    scope: ['console'],
                    issuedAt: 100,
                    expiresAt: 5_000,
                    issuer: 'A',
                })
            )
        )
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            addresses: { 'ws://b': linkInto(b) },
        })

        await a.run(new RosterGossip.live().seed('ws://b'))
        const live = await a.run(new RosterGossip.live().admissions())

        expect(await knownNodes(a)).toEqual(['B'])
        expect(live.admissions).toContainEqual({
            nodeId: 'B',
            kind: 'operator',
            scope: ['console'],
            issuedAt: 100,
            expiresAt: 5_000,
            issuer: 'A',
        })
        expect(live.events).toEqual([])

        // Once the deadline passes, the same admission is still listed (the trail says what was true) but the expiry
        // is derived from `expiresAt`, so it appears without anyone writing an entry.
        await a.run(
            Effect.flatMap(AgentStore, (store) =>
                store.putAdmission({
                    nodeId: 'A',
                    kind: 'operator',
                    scope: ['mesh'],
                    issuedAt: 0,
                    expiresAt: 500,
                    issuer: 'A',
                })
            )
        )
        const expired = await a.run(new RosterGossip.live().admissions())
        expect(expired.admissions).toContainEqual({
            nodeId: 'A',
            kind: 'operator',
            scope: ['mesh'],
            issuedAt: 0,
            expiresAt: 500,
            issuer: 'A',
        })
        expect(expired.events).toContainEqual({
            at: 500,
            action: 'expire',
            subject: 'A',
            actor: 'system',
        })
    })
})
