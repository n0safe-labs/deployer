import { DatabaseSync } from 'node:sqlite'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    AgentStore,
    agentStoreOver,
} from '../../../../local/agent-store/agent-store'
import {
    SwarmCredential,
    swarmCredentialFrom,
} from '../../../../local/swarm-credential/swarm-credential'
import { HostCommands } from '../../../../network/host-commands.port'
import {
    OVERLAY_SELF_SECRET,
    admitOverlayAddress,
} from '../../../../network/overlay/overlay'
import { type WireguardDump } from '../../../../network/wireguard/wireguard'
import { WireguardDriver } from '../../../../network/wireguard/wireguard.service'
import { WireguardPaths } from '../../../../network/wireguard-paths.port'
import { OverlaySettings } from '../../../../network/wireguard-tick/wireguard-tick.service'
import { AgentLoad } from '../../../mesh/services/agent-load/agent-load.service'
import {
    NodeAgents,
    type KnownAgent,
} from '../../../mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../../mesh/services/node-identity.service'
import { RelayMetrics } from '../../../mesh/services/relay-metrics.service'
import { AdvertisedAddress } from '../../../mesh/services/roster-gossip/roster-gossip.service'

import { NodeStatus } from './node-status.service'

const ADVERTISED = 'ws://10.0.0.7:3106/mesh/ws'

const ourOverlay = {
    wireguardKey: 'our-key',
    meshAddress: '10.88.0.1',
    endpoint: '198.51.100.1:51820',
    listenPort: 51_820,
}

const dump = (latestHandshakeAt: number | null): WireguardDump => ({
    publicKey: 'our-key',
    listenPort: 51_820,
    peers: {
        'peer-a-key': {
            publicKey: 'peer-a-key',
            endpoint: '203.0.113.9:51820',
            allowedIps: ['10.88.0.2/32'],
            latestHandshakeAt,
            rxBytes: 1,
            txBytes: 2,
        },
    },
})

const agent = (
    nodeId: string,
    overlay: KnownAgent['overlay'],
    freshLinks: readonly string[] = []
): KnownAgent => ({
    nodeId,
    address: `ws://${nodeId}.example:4000`,
    overlay,
    labels: {},
    signingKey: '',
    freshLinks: [...freshLinks],
})

/** A node with a real (in-memory) store; the kernel and the roster are the two things a test replaces. */
function statusFixture(
    options: {
        readonly dump?: WireguardDump | null
        readonly agents?: readonly KnownAgent[]
        readonly unreachable?: readonly string[]
        /** The operator's declared public addresses (`MESH_DECLARED_ADDRESSES`). */
        readonly declared?: readonly string[]
    } = {}
) {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const agents = new NodeAgents.live(
        new Map((options.agents ?? []).map((known) => [known.nodeId, known]))
    )
    for (const nodeId of options.unreachable ?? []) {
        Effect.runSync(agents.markUnreachable(nodeId, 60_000))
    }
    const driver = {
        dump: () => Effect.succeed(options.dump ?? null),
    } as unknown as WireguardDriver['Service']

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | AgentStore
            | NodeIdentity
            | NodeAgents
            | WireguardDriver
            | HostCommands
            | WireguardPaths
            | SwarmCredential
            | AgentLoad
            | RelayMetrics
            | AdvertisedAddress
            | OverlaySettings
        >
    ) => {
        const provided = effect.pipe(
            Effect.provideService(AgentStore, store),
            Effect.provideService(NodeIdentity, { nodeId: 'node-a' })
        )
        // The fake driver never runs a host command, but the driver's type carries the ports it would use.
        const withPorts = provided.pipe(
            Effect.provideService(NodeAgents, agents),
            Effect.provideService(WireguardDriver, driver),
            Effect.provideService(HostCommands, new HostCommands.live()),
            Effect.provideService(WireguardPaths, new WireguardPaths.live()),
            Effect.provideService(
                SwarmCredential,
                swarmCredentialFrom({
                    secret: 'swarm-secret',
                    swarmId: 'swarm-1',
                })
            ),
            Effect.provideService(
                AgentLoad,
                new AgentLoad.live({ now: () => 0, eventLoopLagMs: () => 3 })
            ),
            Effect.provideService(RelayMetrics, new RelayMetrics.live()),
            Effect.provideService(AdvertisedAddress, { address: ADVERTISED }),
            Effect.provideService(OverlaySettings, {
                listenPort: 51_820,
                declared: options.declared ?? [],
                stunServers: [],
                relayForwarder: false,
            })
        )
        return Effect.runPromise(withPorts)
    }

    return { store, run }
}

describe('NodeStatus', () => {
    it("answers with the interface down and the roster's peers when the overlay interface is absent", async () => {
        const node = statusFixture({
            agents: [
                agent('node-b', {
                    wireguardKey: 'peer-a-key',
                    meshAddress: '10.88.0.2',
                    endpoint: '203.0.113.9:51820',
                    listenPort: 51_820,
                }),
            ],
        })

        const status = await node.run(new NodeStatus.live().status())

        expect(status).toEqual({
            agentId: 'node-a',
            swarmId: 'swarm-1',
            version: expect.any(String),
            advertiseAddress: ADVERTISED,
            load: { eventLoopLagMs: 3, bytesPerSecond: 0, openStreams: 0 },
            relay: {
                forwarded: 0,
                noRoute: 0,
                unreachable: 0,
                udpRelayed: 0,
                udpDropped: 0,
            },
            interfaceUp: false,
            // No overlay identity was ever applied: the node has not configured a listener, which is not port 51820.
            overlayState: 'unconfigured',
            meshAddress: null,
            listenPort: null,
            endpoint: null,
            declaredAddresses: [],
            declaredAddressInUse: false,
            // NET-059: the settlement the overlay pass would make from the empty roster.
            overlayAdmission: admitOverlayAddress(
                'node-a',
                0,
                new Map([['node-b', '10.88.0.2']])
            ),
            blocked: [],
            peers: [
                {
                    nodeId: 'node-b',
                    meshAddress: '10.88.0.2',
                    endpoint: '203.0.113.9:51820',
                    latestHandshakeAt: null,
                    // An endpoint exists and nothing has handshaken: it is being tried, not silently not-relayed.
                    path: 'trying',
                },
            ],
        })
    })

    it('says the overlay is down when an identity exists but the kernel has no interface', async () => {
        const node = statusFixture({ dump: null })
        await Effect.runPromise(
            node.store.putSecret(
                OVERLAY_SELF_SECRET,
                JSON.stringify(ourOverlay)
            )
        )

        const status = await node.run(new NodeStatus.live().status())

        expect(status).toMatchObject({
            interfaceUp: false,
            overlayState: 'down',
            meshAddress: '10.88.0.1',
            listenPort: 51_820,
        })
    })

    it('reports an unreachable peer as unreachable, and a relayed one as relayed', async () => {
        const peer = agent('node-b', {
            wireguardKey: 'peer-a-key',
            meshAddress: '10.88.0.2',
            endpoint: '203.0.113.9:51820',
            listenPort: 51_820,
        })
        const unreachable = statusFixture({
            dump: null,
            agents: [peer],
            unreachable: ['node-b'],
        })
        expect(
            (await unreachable.run(new NodeStatus.live().status())).peers[0]
                ?.path
        ).toBe('unreachable')

        // A relay fresh to both sides is chosen for the unreachable target; the peer's path is the relay.
        const relayed = statusFixture({
            dump: null,
            agents: [
                peer,
                agent(
                    'relay',
                    {
                        wireguardKey: 'relay-key',
                        meshAddress: '10.88.0.3',
                        endpoint: '198.51.100.3:51820',
                        listenPort: 51_820,
                    },
                    ['node-a', 'node-b']
                ),
            ],
            unreachable: ['node-b'],
        })
        expect(
            (await relayed.run(new NodeStatus.live().status())).peers.find(
                (candidate) => candidate.nodeId === 'node-b'
            )?.path
        ).toBe('relayed')
    })

    it('reports the endpoint it advertises and whether it is the address the operator declared (NET-057)', async () => {
        const inUse = statusFixture({ declared: ['198.51.100.1'] })
        await Effect.runPromise(
            inUse.store.putSecret(
                OVERLAY_SELF_SECRET,
                JSON.stringify(ourOverlay)
            )
        )
        expect(await inUse.run(new NodeStatus.live().status())).toMatchObject({
            endpoint: '198.51.100.1:51820',
            declaredAddresses: ['198.51.100.1'],
            declaredAddressInUse: true,
        })

        // A declaration the agent refused (or an older one it superseded): the operator must be able to see that the
        // address in the network page is not the one peers are dialling.
        const refused = statusFixture({ declared: ['203.0.113.7'] })
        await Effect.runPromise(
            refused.store.putSecret(
                OVERLAY_SELF_SECRET,
                JSON.stringify(ourOverlay)
            )
        )
        expect(await refused.run(new NodeStatus.live().status())).toMatchObject(
            {
                endpoint: '198.51.100.1:51820',
                declaredAddresses: ['203.0.113.7'],
                declaredAddressInUse: false,
            }
        )
    })

    it("reads this node's overlay address and the peer's handshake, by public key, from a live interface", async () => {
        const node = statusFixture({
            dump: dump(1_700_000_000_000),
            agents: [
                agent('node-b', {
                    wireguardKey: 'peer-a-key',
                    meshAddress: '10.88.0.2',
                    endpoint: '203.0.113.9:51820',
                    listenPort: 51_820,
                }),
            ],
        })
        await Effect.runPromise(
            node.store.putSecret(
                OVERLAY_SELF_SECRET,
                JSON.stringify(ourOverlay)
            )
        )

        const status = await node.run(new NodeStatus.live().status())

        expect(status).toMatchObject({
            interfaceUp: true,
            overlayState: 'up',
            meshAddress: '10.88.0.1',
            listenPort: 51_820,
            peers: [
                {
                    nodeId: 'node-b',
                    latestHandshakeAt: 1_700_000_000_000,
                    path: 'direct',
                },
            ],
        })
    })

    it('lists a peer with no overlay as nulls instead of hiding it, and no peer as an empty list', async () => {
        const node = statusFixture({
            dump: dump(null),
            agents: [agent('node-b', null)],
        })

        const withPeer = await node.run(new NodeStatus.live().status())
        expect(withPeer.peers).toEqual([
            {
                nodeId: 'node-b',
                meshAddress: null,
                endpoint: null,
                latestHandshakeAt: null,
                // Nothing to dial yet: an unknown path, not a quiet "not relayed".
                path: 'unknown',
            },
        ])

        const alone = statusFixture()
        expect((await alone.run(new NodeStatus.live().status())).peers).toEqual(
            []
        )
    })
})
