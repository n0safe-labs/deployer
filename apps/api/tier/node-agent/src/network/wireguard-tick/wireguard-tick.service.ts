import { Context, Effect } from 'effect'

import { isAgentDraining } from '@deployer/mesh-client'

import { AgentStore, type AgentStoreError } from '../../local/agent-store/agent-store'
import { NodeAgents } from '../../modules/mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../modules/mesh/services/node-identity.service'
import { RelayMetrics } from '../../modules/mesh/services/relay-metrics.service'
import { AdvertisedAddress } from '../../modules/mesh/services/roster-gossip/roster-gossip.service'

import {
    type ReflexiveCandidate,
    chooseEndpoint,
    discoverReflexiveEndpoint,
    judgeDeclaredAddresses,
} from '../endpoint-discovery/endpoint-discovery'
import { lanAddresses } from '../host-addresses/host-addresses'
import {
    MESH_REVOKED_SECRET,
    OVERLAY_PREFIX_LENGTH,
    OVERLAY_SALT_SECRET,
    OVERLAY_SELF_SECRET,
    RELAY_FRESH_LINKS_SECRET,
    WIREGUARD_KEEPALIVE_SECONDS,
    WIREGUARD_PRIVATE_KEY_SECRET,
    WIREGUARD_PUBLIC_KEY_SECRET,
    type OverlayAdmission,
    type OverlaySelf,
    admitOverlayAddress,
} from '../overlay/overlay'
import { RelayForwarder } from '../relay-forwarder/relay-forwarder'
import { RELAY_MTU, chooseRelay, relayedEndpoint } from '../relay-plan/relay-plan'
import {
    freshHandshakeKeys,
    renderWireguardConfig,
    type PlannedPeer,
} from '../wireguard/wireguard'
import { WireguardDriver } from '../wireguard/wireguard.service'

import type { HostCommands } from '../host-commands.port'
import type { WireguardPaths } from '../wireguard-paths.port'
import type { WireguardCommandError } from '../wireguard/wireguard.errors'

/** Where this node's WireGuard listener answers: deployment configuration, not node state. */
export class OverlaySettings extends Context.Service<
    OverlaySettings,
    {
        readonly listenPort: number
        readonly declared: readonly string[]
        readonly stunServers: readonly string[]
        /** Whether this member serves as a UDP relay for partitioned pairs (NET-073). */
        readonly relayForwarder: boolean
    }
>()('node-agent/OverlaySettings') {}

/** A reflexive lookup is best-effort and off the critical path only barely: a pass must not wait on the internet. */
const REFLEXIVE_TIMEOUT_MS = 2_000

/** The last endpoint a STUN server answered with: a flaky server must not drop the endpoint on a later pass. */
let cachedReflexive: ReflexiveCandidate | null = null

/** Declared addresses already reported as not-this-node: the pass runs every few seconds and must not flood the log. */
const refusedDeclared = new Set<string>()

/** A failed STUN lookup is retried after this long, not on every pass: a dead server must not stall each convergence. */
const REFLEXIVE_RETRY_MS = 60_000
let reflexiveRetryAt = 0

const CAUSE_LIMIT = 300

const boundedCause = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, CAUSE_LIMIT)

const lastConvergenceByNode = new Map<string, string>()

/** Reset module-level dedupe/caches between specs. */
export const resetWireguardTickState = (): void => {
    lastConvergenceByNode.clear()
    cachedReflexive = null
    refusedDeclared.clear()
    reflexiveRetryAt = 0
}

const convergenceKey = (result: WireguardConvergence): string =>
    result.applied
        ? `applied:${result.address}:${String(result.peers)}:${String(result.salt)}`
        : `waiting:${result.reason}`

const noteConvergence = (
    nodeId: string,
    result: WireguardConvergence
): Effect.Effect<void> => {
    const key = convergenceKey(result)
    if (lastConvergenceByNode.get(nodeId) === key) return Effect.void
    lastConvergenceByNode.set(nodeId, key)

    if (result.applied) {
        return Effect.logInfo(
            `WireGuard applied on ${nodeId}: address=${result.address} peers=${String(result.peers)} salt=${String(result.salt)}`
        )
    }
    if (result.reason === 'revoked') {
        return Effect.logWarning(
            `WireGuard revoked on ${nodeId}: overlay interface removed; rebuilding is blocked`
        )
    }
    return Effect.logInfo(
        `WireGuard not applied on ${nodeId}: ${result.reason}`
    )
}

/**
 * The endpoint this node advertises, discovered rather than only configured.
 *
 * STUN is asked when its answer can change the decision: no other source names an endpoint, or a declared address is not
 * on this host, so only the NAT's answer can vouch for it. A node with a usable local address never waits on the
 * internet, and a cached answer survives a server that stops answering.
 *
 * A declared address that neither an interface nor STUN vouches for is refused here (NET-057) instead of being
 * advertised: peers would dial a machine that is not this node, and the node would lose its link with no visible cause.
 */
const chooseSelfEndpoint = Effect.fn('WireguardTick.chooseSelfEndpoint')(
    function* (advertisedUrl: string, settings: OverlaySettings['Service']) {
        const lan = lanAddresses()
        const unconfirmed = settings.declared.filter(
            (address) => !lan.includes(address)
        )
        const needsReflexive =
            chooseEndpoint({
                advertisedUrl,
                declared: [],
                lan,
                reflexive: null,
                listenPort: settings.listenPort,
            }) === null
        const wanted = unconfirmed.length > 0 || needsReflexive

        let reflexive = settings.stunServers.length > 0 ? cachedReflexive : null
        if (
            wanted &&
            settings.stunServers.length > 0 &&
            reflexive === null &&
            Date.now() >= reflexiveRetryAt
        ) {
            reflexiveRetryAt = Date.now() + REFLEXIVE_RETRY_MS
            const attempt = yield* Effect.promise(async () => {
                try {
                    const candidate = await discoverReflexiveEndpoint(
                        settings.stunServers,
                        settings.listenPort,
                        REFLEXIVE_TIMEOUT_MS
                    )
                    return {
                        candidate,
                        failed: false as const,
                        cause: undefined as unknown,
                    }
                } catch (cause) {
                    return {
                        candidate: null,
                        failed: true as const,
                        cause,
                    }
                }
            })
            if (attempt.failed) {
                yield* Effect.logWarning(
                    `STUN lookup failed (will retry in ${String(REFLEXIVE_RETRY_MS / 1000)}s): ${boundedCause(attempt.cause)}`
                )
            } else if (attempt.candidate === null) {
                yield* Effect.logWarning(
                    `STUN lookup failed (will retry in ${String(REFLEXIVE_RETRY_MS / 1000)}s): no STUN server answered`
                )
            } else {
                reflexive = attempt.candidate
                cachedReflexive = reflexive
            }
        }

        const verdicts = judgeDeclaredAddresses({
            declared: settings.declared,
            lan,
            reflexive: reflexive?.address ?? null,
        })
        for (const verdict of verdicts) {
            if (verdict.accepted || refusedDeclared.has(verdict.address))
                continue
            refusedDeclared.add(verdict.address)
            yield* Effect.logWarning(
                `Refusing declared address ${verdict.address}: STUN reports ${reflexive?.address ?? 'nothing'} for this node, so the declared address belongs to another host`
            )
        }

        return chooseEndpoint({
            advertisedUrl,
            declared: verdicts
                .filter((verdict) => verdict.accepted)
                .map((verdict) => verdict.address),
            lan,
            reflexive,
            listenPort: settings.listenPort,
        })
    }
)

export type WireguardConvergence =
    | {
          readonly applied: true
          readonly address: string
          readonly peers: number
          readonly salt: number
      }
    | {
          readonly applied: false
          readonly reason: 'no-keys' | 'no-endpoint' | 'revoked'
      }

/**
 * One convergence pass: this node's key pair, its overlay address and every peer's plan, applied to the kernel.
 *
 * Everything a pass decides comes from the store and the roster, so a pass can be replayed at any time and a node that
 * restarts converges on the same interface without a coordinator.
 */
export class WireguardTick extends Context.Service<
    WireguardTick,
    {
        readonly convergeOnce: () => Effect.Effect<
            WireguardConvergence,
            AgentStoreError | WireguardCommandError,
            | AgentStore
            | NodeIdentity
            | NodeAgents
            | AdvertisedAddress
            | OverlaySettings
            | WireguardDriver
            | HostCommands
            | WireguardPaths
            | RelayForwarder
            | RelayMetrics
        >
        /**
         * Settle this node's overlay address against the roster as it stands now (NET-059), starting from `startSalt` or
         * from the stored salt, and persist the salt it lands on. The join path calls this so a collision is retried when
         * the node joins, not only on the next pass.
         */
        readonly admit: (
            startSalt?: number
        ) => Effect.Effect<
            OverlayAdmission,
            AgentStoreError,
            AgentStore | NodeIdentity | NodeAgents
        >
        /**
         * The operator's "retry admission" (NET-059): abandon the current salt and settle from the next one, so a node
         * stuck on an address a lower id holds (or whose peer has not gossiped yet) gets a different address. The next
         * overlay pass applies it to the interface.
         */
        readonly retryAdmission: () => Effect.Effect<
            OverlayAdmission,
            AgentStoreError,
            AgentStore | NodeIdentity | NodeAgents
        >
    }
>()('node-agent/WireguardTick') {
    static readonly live = class WireguardTickImpl {
        admit(startSalt?: number) {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const identity = yield* NodeIdentity
                const agents = yield* NodeAgents

                const stored = Number(yield* store.secret(OVERLAY_SALT_SECRET))
                const current = Number.isFinite(stored) ? stored : 0
                const taken = new Map(
                    (yield* agents.known()).flatMap((agent) =>
                        agent.nodeId !== identity.nodeId &&
                        agent.overlay !== null
                            ? [
                                  [
                                      agent.nodeId,
                                      agent.overlay.meshAddress,
                                  ] as const,
                              ]
                            : []
                    )
                )

                const admission = admitOverlayAddress(
                    identity.nodeId,
                    startSalt ?? current,
                    taken
                )
                if (admission.salt !== current || !Number.isFinite(stored))
                    yield* store.putSecret(
                        OVERLAY_SALT_SECRET,
                        String(admission.salt)
                    )
                return admission
            })
        }

        retryAdmission() {
            return Effect.gen({ self: this }, function* () {
                const store = yield* AgentStore
                const stored = Number(yield* store.secret(OVERLAY_SALT_SECRET))
                const current = Number.isFinite(stored) ? stored : 0
                return yield* this.admit(current + 1)
            })
        }

        convergeOnce() {
            return Effect.gen({ self: this }, function* () {
                const store = yield* AgentStore
                const driver = yield* WireguardDriver
                const identity = yield* NodeIdentity
                const agents = yield* NodeAgents
                const advertised = yield* AdvertisedAddress
                const settings = yield* OverlaySettings

                // NET-062: a revoked member never brings the overlay back. The gossip pass sets this flag when the
                // replicated roster carries this node's own block; the pass that reads it removes the interface. A
                // restarted agent reads the same flag, so the teardown survives the process.
                if ((yield* store.secret(MESH_REVOKED_SECRET)) !== undefined) {
                    yield* driver.removeInterface()
                    const result = {
                        applied: false,
                        reason: 'revoked',
                    } as const
                    yield* noteConvergence(identity.nodeId, result)
                    return result
                }

                const endpoint = yield* chooseSelfEndpoint(
                    advertised.address,
                    settings
                )
                if (endpoint === null) {
                    const result = {
                        applied: false,
                        reason: 'no-endpoint',
                    } as const
                    yield* noteConvergence(identity.nodeId, result)
                    return result
                }

                const storedPrivateKey = yield* store.secret(
                    WIREGUARD_PRIVATE_KEY_SECRET
                )
                const storedPublicKey = yield* store.secret(
                    WIREGUARD_PUBLIC_KEY_SECRET
                )
                let privateKey: string
                let publicKey: string
                if (
                    storedPrivateKey === undefined ||
                    storedPublicKey === undefined
                ) {
                    const generated = yield* driver.generateKeypair()
                    yield* store.putSecret(
                        WIREGUARD_PRIVATE_KEY_SECRET,
                        generated.privateKey
                    )
                    yield* store.putSecret(
                        WIREGUARD_PUBLIC_KEY_SECRET,
                        generated.publicKey
                    )
                    privateKey = generated.privateKey
                    publicKey = generated.publicKey
                } else {
                    privateKey = storedPrivateKey
                    publicKey = storedPublicKey
                }

                const known = yield* agents.known()
                const others = known.flatMap((agent) =>
                    agent.nodeId !== identity.nodeId && agent.overlay !== null
                        ? [
                              {
                                  nodeId: agent.nodeId,
                                  overlay: agent.overlay,
                                  labels: agent.labels,
                              },
                          ]
                        : []
                )
                const settled = yield* this.admit()

                // NET-073: a peer this node cannot reach directly is dialled through a member that is fresh to both.
                // The candidate set is every other known member; `chooseRelay` refuses chains and picks by node id.
                // NET-047: a member draining for an agent replacement is never a relay — it may lose its process (not
                // its interface) mid-call, and a relay that disappears takes the relayed path with it.
                const freshById = new Map(
                    known.map((agent) => [agent.nodeId, agent.freshLinks])
                )
                const candidates = others
                    .filter((agent) => !isAgentDraining(agent.labels))
                    .map((agent) => ({
                        nodeId: agent.nodeId,
                        meshAddress: agent.overlay.meshAddress,
                        freshLinks: freshById.get(agent.nodeId) ?? [],
                    }))
                // Using a relay and serving as one are separate roles: a member that does not forward for others still
                // dials an unreachable peer through one. Coupling them left such a node with a silently dead link.
                const relayed = new Map<string, string>()
                for (const agent of others) {
                    const relay = chooseRelay({
                        selfId: identity.nodeId,
                        targetId: agent.nodeId,
                        targetUnreachable: yield* agents.isUnreachable(
                            agent.nodeId
                        ),
                        candidates,
                    })
                    if (relay !== null) {
                        relayed.set(
                            agent.nodeId,
                            relayedEndpoint(relay, agent.overlay.wireguardKey)
                        )
                    }
                }

                const peers: readonly PlannedPeer[] = others.map((agent) => ({
                    wireguardKey: agent.overlay.wireguardKey,
                    allowedIps: [`${agent.overlay.meshAddress}/32`],
                    endpoint:
                        relayed.get(agent.nodeId) ?? agent.overlay.endpoint,
                    persistentKeepaliveSeconds: WIREGUARD_KEEPALIVE_SECONDS,
                }))

                const self: OverlaySelf = {
                    wireguardKey: publicKey,
                    meshAddress: settled.address,
                    endpoint,
                    listenPort: settings.listenPort,
                }
                // Before the kernel: a node that crashes here still advertises what it will hold, not an address it does not.
                yield* store.putSecret(
                    OVERLAY_SELF_SECRET,
                    JSON.stringify(self)
                )

                // Serve as a relay for every peer this node can reach: if two other members pick this one, the port is
                // already bound and forwarding. Idempotent, so a quiet pass touches no socket.
                if (settings.relayForwarder) {
                    const forwarder = yield* RelayForwarder
                    for (const agent of others) {
                        yield* forwarder.ensure({
                            bindAddress: settled.address,
                            targetKey: agent.overlay.wireguardKey,
                            endpoint: agent.overlay.endpoint,
                        })
                    }
                }

                yield* driver.ensureInterface(
                    settled.address,
                    OVERLAY_PREFIX_LENGTH,
                    relayed.size > 0 ? RELAY_MTU : undefined
                )
                yield* driver.syncConfig(
                    renderWireguardConfig({
                        privateKey,
                        listenPort: settings.listenPort,
                        peers,
                    })
                )

                // Publish the fresh-handshake set this member can relay for: the fact the next relay decision reads.
                const dumpAfter = yield* driver.dump()
                const freshKeys = freshHandshakeKeys(dumpAfter, Date.now())
                yield* store.putSecret(
                    RELAY_FRESH_LINKS_SECRET,
                    JSON.stringify(
                        others
                            .filter((agent) =>
                                freshKeys.has(agent.overlay.wireguardKey)
                            )
                            .map((agent) => agent.nodeId)
                    )
                )

                const result = {
                    applied: true,
                    address: settled.address,
                    peers: peers.length,
                    salt: settled.salt,
                } as const
                yield* noteConvergence(identity.nodeId, result)
                return result
            })
        }
    }
}
