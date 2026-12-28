import { DatabaseSync } from 'node:sqlite'

import { Effect, Logger } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AgentOverlay } from '@deployer/node-agent-contracts'

import { AgentStore, agentStoreOver } from '../../local/agent-store/agent-store'
import { NodeAgents } from '../../modules/mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../modules/mesh/services/node-identity.service'
import { RelayMetrics } from '../../modules/mesh/services/relay-metrics.service'
import { AdvertisedAddress } from '../../modules/mesh/services/roster-gossip/roster-gossip.service'

import { HostCommands } from '../host-commands.port'
import {
    MESH_REVOKED_SECRET,
    OVERLAY_PREFIX_LENGTH,
    OVERLAY_SALT_SECRET,
    OVERLAY_SELF_SECRET,
    WIREGUARD_PRIVATE_KEY_SECRET,
    WIREGUARD_PUBLIC_KEY_SECRET,
    overlayAddressFor,
    parseOverlaySelf,
    settleOverlayAddress,
} from '../overlay/overlay'
import { RelayForwarder } from '../relay-forwarder/relay-forwarder'
import { RELAY_MTU, relayPortFor } from '../relay-plan/relay-plan'

// No real interface on the test host: the LAN source is decided by each case.
const lan = vi.hoisted(() => ({ addresses: [] as string[] }))
vi.mock('../host-addresses/host-addresses', () => ({
    lanAddresses: () => lan.addresses,
}))

/**
 * STUN is the only way a declared address can be confirmed, and the tick caches the first answer for the process: a
 * test sets the answer here instead of reaching a real server. Ordered first, so the cache holds what this file says.
 */
const stun = vi.hoisted(() => ({
    answer: null as {
        address: string
        port: number
        portTrusted: boolean
    } | null,
    failure: undefined as unknown,
    calls: 0,
}))
vi.mock('../endpoint-discovery/endpoint-discovery', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../endpoint-discovery/endpoint-discovery')>()),
    discoverReflexiveEndpoint: () => {
        stun.calls += 1
        if (stun.failure !== undefined) return Promise.reject(stun.failure)
        return Promise.resolve(stun.answer)
    },
}))

import { WireguardPaths } from '../wireguard-paths.port'
import {
    OverlaySettings,
    WireguardTick,
    resetWireguardTickState,
    type WireguardConvergence,
} from './wireguard-tick.service'
import { WireguardDriver, type WireguardDriverShape } from '../wireguard/wireguard.service'

const PEER: AgentOverlay = {
    wireguardKey: 'PEERKEY',
    meshAddress: '10.88.2.3',
    endpoint: 'peer.example:51820',
    listenPort: 51820,
}

const SELF_OVERLAY: AgentOverlay = {
    wireguardKey: 'SELFKEY',
    meshAddress: '10.88.9.9',
    endpoint: 'self.example:51820',
    listenPort: 51820,
}

function agent(
    nodeId: string,
    overlay: AgentOverlay | null,
    freshLinks: string[] = []
) {
    return {
        nodeId,
        address: `ws://${nodeId}`,
        overlay,
        labels: {},
        freshLinks,
    }
}

function harness(
    options: {
        nodeId?: string
        advertised?: string
        listenPort?: number
        declared?: readonly string[]
        stunServers?: readonly string[]
        agents?: readonly ReturnType<typeof agent>[]
        relayForwarder?: boolean
        unreachable?: readonly string[]
    } = {}
) {
    const nodeId = options.nodeId ?? 'node-self'
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const calls: string[] = []
    const configs: string[] = []
    const mtus: (number | undefined)[] = []
    const removals: string[] = []
    let generated = 0

    const driver: WireguardDriverShape = {
        ensureInterface: (address, prefix, mtu) =>
            Effect.sync(() => {
                calls.push(`ensure ${address}/${String(prefix)}`)
                mtus.push(mtu)
            }),
        syncConfig: (config) =>
            Effect.sync(() => {
                configs.push(config)
            }),
        dump: () => Effect.succeed(null),
        generateKeypair: () =>
            Effect.sync(() => {
                generated += 1
                return {
                    privateKey: `priv-${String(generated)}`,
                    publicKey: `pub-${String(generated)}`,
                }
            }),
        removeInterface: () =>
            Effect.sync(() => {
                removals.push('remove')
            }),
    }

    const agents = new NodeAgents.live(
        new Map((options.agents ?? []).map((entry) => [entry.nodeId, entry]))
    )
    for (const nodeId of options.unreachable ?? []) {
        Effect.runSync(agents.markUnreachable(nodeId, 60_000))
    }
    const commands = {
        run: () => Effect.succeed({ code: 0, stdout: '', stderr: '' }),
        runWithInput: () => Effect.succeed({ code: 0, stdout: '', stderr: '' }),
    }
    const logs: { level: string; message: string }[] = []
    const logger = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            logs.push({ level: String(logLevel), message: String(message) })
        }),
    ])

    const run = () =>
        Effect.runPromise(
            Effect.flatMap(WireguardTick, (tick) => tick.convergeOnce()).pipe(
                Effect.provideService(WireguardTick, new WireguardTick.live()),
                Effect.provideService(AgentStore, store),
                Effect.provideService(NodeIdentity, { nodeId }),
                Effect.provideService(NodeAgents, agents),
                Effect.provideService(AdvertisedAddress, {
                    address:
                        options.advertised ?? 'ws://node.example:7000/mesh/ws',
                }),
                Effect.provideService(OverlaySettings, {
                    listenPort: options.listenPort ?? 51820,
                    declared: options.declared ?? [],
                    stunServers: options.stunServers ?? [],
                    relayForwarder: options.relayForwarder ?? false,
                }),
                Effect.provideService(
                    RelayForwarder,
                    new RelayForwarder.live()
                ),
                Effect.provideService(RelayMetrics, new RelayMetrics.live()),
                Effect.provideService(WireguardDriver, driver),
                Effect.provideService(WireguardPaths, {
                    interfaceName: 'wg-test',
                    configPath: '/tmp/mesh-wg-test.conf',
                }),
                Effect.provideService(HostCommands, commands),
                Effect.provide(logger)
            ) as Effect.Effect<WireguardConvergence>
        )

    const secret = (name: string) => Effect.runPromise(store.secret(name))

    return {
        nodeId,
        calls,
        configs,
        mtus,
        removals,
        store,
        logs,
        get generated() {
            return generated
        },
        run,
        secret,
    }
}

describe('WireguardTick', () => {
    afterEach(() => {
        lan.addresses = []
        stun.answer = null
        stun.failure = undefined
        stun.calls = 0
        resetWireguardTickState()
    })

    it("generates its keys once, advertises itself and applies the peers' plan", async () => {
        const tick = harness({ agents: [agent('peer-1', PEER)] })
        const settled = settleOverlayAddress(
            tick.nodeId,
            0,
            new Map([['peer-1', PEER.meshAddress]])
        )

        const result = await tick.run()

        expect(result).toEqual({
            applied: true,
            address: settled.address,
            peers: 1,
            salt: settled.salt,
        })
        expect(tick.generated).toBe(1)
        expect(await tick.secret(WIREGUARD_PRIVATE_KEY_SECRET)).toBe('priv-1')
        expect(await tick.secret(WIREGUARD_PUBLIC_KEY_SECRET)).toBe('pub-1')
        expect(
            parseOverlaySelf(await tick.secret(OVERLAY_SELF_SECRET))
        ).toEqual({
            wireguardKey: 'pub-1',
            meshAddress: settled.address,
            endpoint: 'node.example:51820',
            listenPort: 51820,
        })
        expect(tick.calls).toEqual([
            `ensure ${settled.address}/${String(OVERLAY_PREFIX_LENGTH)}`,
        ])
        expect(tick.configs).toHaveLength(1)
        expect(tick.configs[0]).toContain('PrivateKey = priv-1')
        expect(tick.configs[0]).toContain('ListenPort = 51820')
        expect(tick.configs[0]).toContain('PublicKey = PEERKEY')
        expect(tick.configs[0]).toContain('AllowedIPs = 10.88.2.3/32')
        expect(tick.configs[0]).toContain('Endpoint = peer.example:51820')
        expect(tick.configs[0]).toContain('PersistentKeepalive = 25')
    })

    it('excludes itself and skips a peer with no overlay', async () => {
        const tick = harness({
            agents: [
                agent('node-self', SELF_OVERLAY),
                agent('peer-null', null),
                agent('peer-1', PEER),
            ],
        })

        const result = await tick.run()

        expect(result.applied && result.peers).toBe(1)
        expect(tick.configs[0]).not.toContain('SELFKEY')
        expect(tick.configs[0]?.match(/\[Peer\]/g)).toHaveLength(1)
    })

    it('moves to the next salt when a lower node id holds its address, and remembers it', async () => {
        const held = overlayAddressFor('node-self', 0)
        const tick = harness({
            agents: [agent('aaa', { ...PEER, meshAddress: held })],
        })

        const result = await tick.run()

        expect(result.applied).toBe(true)
        if (!result.applied) throw new Error('expected the pass to apply')
        expect(result.salt).toBeGreaterThan(0)
        expect(result.address).not.toBe(held)
        expect(await tick.secret(OVERLAY_SALT_SECRET)).toBe(String(result.salt))
        expect(tick.calls).toEqual([
            `ensure ${result.address}/${String(OVERLAY_PREFIX_LENGTH)}`,
        ])
    })

    it('applies nothing when the advertised address names no host', async () => {
        const tick = harness({ advertised: 'not-a-url' })

        const result = await tick.run()

        expect(result).toEqual({ applied: false, reason: 'no-endpoint' })
        expect(tick.generated).toBe(0)
        expect(tick.calls).toEqual([])
        expect(tick.configs).toEqual([])
        expect(await tick.secret(WIREGUARD_PRIVATE_KEY_SECRET)).toBeUndefined()
    })

    it('advertises a declared address when the URL names no host, and applies', async () => {
        const tick = harness({
            advertised: 'not-a-url',
            declared: ['203.0.113.7'],
        })

        const result = await tick.run()

        expect(result.applied).toBe(true)
        expect(tick.configs).toHaveLength(1)
        expect(
            parseOverlaySelf(await tick.secret(OVERLAY_SELF_SECRET))?.endpoint
        ).toBe('203.0.113.7:51820')
    })

    it('accepts a declared address that is one of this host interfaces, without asking STUN (NET-057)', async () => {
        lan.addresses = ['203.0.113.7']
        stun.answer = {
            address: '198.51.100.9',
            port: 51820,
            portTrusted: true,
        }
        try {
            const tick = harness({
                advertised: 'not-a-url',
                declared: ['203.0.113.7'],
            })

            await tick.run()

            expect(
                parseOverlaySelf(await tick.secret(OVERLAY_SELF_SECRET))
                    ?.endpoint
            ).toBe('203.0.113.7:51820')
        } finally {
            lan.addresses = []
        }
    })

    it('refuses a declared address STUN proves belongs to another host, and advertises the reflexive one (NET-057)', async () => {
        // The answer is what the agent's own STUN query says about this host; the declaration says something else, so a
        // peer told to dial it would reach a machine this node is not.
        stun.answer = {
            address: '198.51.100.9',
            port: 51820,
            portTrusted: true,
        }
        const tick = harness({
            advertised: 'not-a-url',
            declared: ['203.0.113.7'],
            stunServers: ['stun.example:3478'],
        })

        const result = await tick.run()

        expect(result.applied).toBe(true)
        expect(
            parseOverlaySelf(await tick.secret(OVERLAY_SELF_SECRET))?.endpoint
        ).toBe('198.51.100.9:51820')
    })

    it('applies nothing when neither the URL nor declared nor LAN nor STUN names an endpoint', async () => {
        const tick = harness({ advertised: '' })

        expect(await tick.run()).toEqual({
            applied: false,
            reason: 'no-endpoint',
        })
        expect(tick.configs).toEqual([])
    })

    it('reuses the stored keys on the next pass', async () => {
        const tick = harness({ agents: [agent('peer-1', PEER)] })

        await tick.run()
        await tick.run()

        expect(tick.generated).toBe(1)
        expect(tick.configs).toHaveLength(2)
        expect(tick.configs[1]).toContain('PrivateKey = priv-1')
        expect(await tick.secret(WIREGUARD_PUBLIC_KEY_SECRET)).toBe('pub-1')
    })

    it('dials an unreachable peer through a member that is fresh to both, with a relay MTU (NET-073)', async () => {
        const relay: AgentOverlay = {
            wireguardKey: 'RELAYKEY',
            meshAddress: '10.88.0.3',
            endpoint: 'relay.example:51820',
            listenPort: 51_820,
        }
        const tick = harness({
            nodeId: 'node-self',
            agents: [
                agent('peer-1', PEER),
                // A relay is only usable when it had a fresh handshake with this node and with the target.
                agent('relay', relay, ['node-self', 'peer-1']),
            ],
            unreachable: ['peer-1'],
            relayForwarder: true,
        })

        await tick.run()

        expect(tick.configs[0]).toContain(
            `Endpoint = 10.88.0.3:${String(relayPortFor(PEER.wireguardKey))}`
        )
        expect(tick.mtus).toContain(RELAY_MTU)
    })

    it('uses a relay even when this member does not forward for others (the two roles are separate)', async () => {
        const relay: AgentOverlay = {
            wireguardKey: 'RELAYKEY',
            meshAddress: '10.88.0.3',
            endpoint: 'relay.example:51820',
            listenPort: 51_820,
        }
        // `relayForwarder` stays off (the default): this node dials through the relay without serving as one.
        const tick = harness({
            nodeId: 'node-self',
            agents: [
                agent('peer-1', PEER),
                agent('relay', relay, ['node-self', 'peer-1']),
            ],
            unreachable: ['peer-1'],
        })

        await tick.run()

        expect(tick.configs[0]).toContain(
            `Endpoint = 10.88.0.3:${String(relayPortFor(PEER.wireguardKey))}`
        )
        expect(tick.mtus).toContain(RELAY_MTU)
    })

    it('keeps the direct endpoint when the target is reachable, even with a candidate relay', async () => {
        const relay: AgentOverlay = {
            wireguardKey: 'RELAYKEY',
            meshAddress: '10.88.0.3',
            endpoint: 'relay.example:51820',
            listenPort: 51_820,
        }
        const tick = harness({
            nodeId: 'node-self',
            agents: [
                agent('peer-1', PEER),
                agent('relay', relay, ['node-self', 'peer-1']),
            ],
            relayForwarder: true,
        })

        await tick.run()

        expect(tick.configs[0]).toContain(`Endpoint = ${PEER.endpoint}`)
        expect(tick.mtus).toEqual([undefined])
    })

    it('refuses to rebuild the interface once a peer reported this node revoked (NET-062)', async () => {
        const tick = harness({ agents: [agent('peer-1', PEER)] })
        await Effect.runPromise(
            tick.store.putSecret(MESH_REVOKED_SECRET, String(Date.now()))
        )

        await expect(tick.run()).resolves.toEqual({
            applied: false,
            reason: 'revoked',
        })
        // The interface is removed, not merely left alone: a revoked member must not stay on the overlay.
        expect(tick.removals).toEqual(['remove'])
        expect(tick.calls).toEqual([])
        expect(tick.configs).toEqual([])
    })

    it('logs applied once for identical passes and again only when the convergence changes', async () => {
        const tick = harness({
            nodeId: 'node-log-applied',
            agents: [agent('peer-1', PEER)],
        })
        const first = await tick.run()
        await tick.run()

        const applied = () =>
            tick.logs.filter((entry) =>
                entry.message.includes('WireGuard applied')
            )
        expect(applied()).toHaveLength(1)
        expect(first.applied).toBe(true)
        if (first.applied) {
            expect(applied()[0]?.message).toContain(first.address)
            expect(applied()[0]?.message).toContain('peers=1')
            expect(applied()[0]?.message).toContain(`salt=${String(first.salt)}`)
        }
        expect(
            tick.logs.some(
                (entry) =>
                    entry.message.includes('priv-') ||
                    entry.message.includes('pub-')
            )
        ).toBe(false)

        const changed = harness({
            nodeId: 'node-log-applied',
            agents: [
                agent('peer-1', PEER),
                agent('peer-2', {
                    ...PEER,
                    wireguardKey: 'PEERKEY2',
                    meshAddress: '10.88.2.4',
                }),
            ],
        })
        await changed.run()

        const after = changed.logs.filter((entry) =>
            entry.message.includes('WireGuard applied')
        )
        expect(after).toHaveLength(1)
        expect(after[0]?.message).toContain('peers=2')
    })

    it('logs a missing endpoint once and logs the applied recovery', async () => {
        const missing = harness({
            nodeId: 'node-log-endpoint',
            advertised: '',
        })
        await missing.run()
        await missing.run()

        expect(
            missing.logs.filter((entry) =>
                entry.message.includes('no-endpoint')
            )
        ).toHaveLength(1)

        const recovered = harness({
            nodeId: 'node-log-endpoint',
            agents: [agent('peer-1', PEER)],
        })
        await recovered.run()

        expect(
            recovered.logs.filter((entry) =>
                entry.message.includes('WireGuard applied')
            )
        ).toHaveLength(1)
    })

    it('warns once on revoked while the state persists', async () => {
        const tick = harness({ agents: [agent('peer-1', PEER)] })
        await Effect.runPromise(
            tick.store.putSecret(MESH_REVOKED_SECRET, String(Date.now()))
        )

        await tick.run()
        await tick.run()

        const warnings = tick.logs.filter(
            (entry) =>
                entry.level === 'Warn' &&
                entry.message.includes('WireGuard revoked')
        )
        expect(warnings).toHaveLength(1)
        expect(
            tick.logs.some((entry) =>
                entry.message.includes('WireGuard applied')
            )
        ).toBe(false)
    })

    it('warns once with a bounded cause when STUN lookup fails', async () => {
        stun.failure = new Error('x'.repeat(500))
        const tick = harness({
            nodeId: 'node-log-stun',
            advertised: 'not-a-url',
            declared: ['203.0.113.7'],
            stunServers: ['stun.example:3478'],
        })

        await tick.run()
        await tick.run()

        expect(stun.calls).toBe(1)
        const failures = tick.logs.filter((entry) =>
            entry.message.includes('STUN lookup failed')
        )
        expect(failures).toHaveLength(1)
        expect(failures[0]?.message).toContain('x'.repeat(300))
        expect(failures[0]?.message).not.toContain('x'.repeat(301))
    })
})
