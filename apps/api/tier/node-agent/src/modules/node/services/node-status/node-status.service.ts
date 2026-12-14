import { Context, Effect } from 'effect'

import { isAgentDraining } from '@deployer/mesh-client'
import { nodeAgentVersion } from '@deployer/node-agent-container'
import type {
    MeshNodePeerPath,
    MeshNodeStatus,
    MeshNodeStatusPeer,
} from '@deployer/node-agent-contracts'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../../local/agent-store/agent-store'
import { SwarmCredential } from '../../../../local/swarm-credential/swarm-credential'
import { HostCommands } from '../../../../network/host-commands.port'
import {
    OVERLAY_SALT_SECRET,
    OVERLAY_SELF_SECRET,
    admitOverlayAddress,
    parseOverlaySelf,
} from '../../../../network/overlay/overlay'
import { chooseRelay } from '../../../../network/relay-plan/relay-plan'
import { WireguardPaths } from '../../../../network/wireguard-paths.port'
import { OverlaySettings } from '../../../../network/wireguard-tick/wireguard-tick.service'
import { WireguardDriver } from '../../../../network/wireguard/wireguard.service'
import { AgentLoad } from '../../../mesh/services/agent-load/agent-load.service'
import { NodeAgents } from '../../../mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../../mesh/services/node-identity.service'
import { RelayMetrics } from '../../../mesh/services/relay-metrics.service'
import { AdvertisedAddress } from '../../../mesh/services/roster-gossip/roster-gossip.service'

/**
 * How this node's traffic reaches one peer, as one state: the question the dashboard asks is not "is it relayed".
 *
 * A peer with no overlay has nothing to dial yet (`unknown`), not a silent `false`; one whose link failed is
 * `unreachable` rather than indistinguishable from a peer that simply has not handshaken yet.
 */
const peerPath = (
    nodeId: string,
    latestHandshakeAt: number | null,
    state: {
        readonly hasOverlay: boolean
        readonly relayed: ReadonlySet<string>
        readonly unreachable: ReadonlySet<string>
    }
): MeshNodePeerPath =>
    !state.hasOverlay
        ? 'unknown'
        : state.relayed.has(nodeId)
          ? 'relayed'
          : latestHandshakeAt !== null
            ? 'direct'
            : state.unreachable.has(nodeId)
              ? 'unreachable'
              : 'trying'

export type NodeStatusShape = {
    /** This node's mesh, read from the kernel and the roster at ask time. */
    readonly status: () => Effect.Effect<
        MeshNodeStatus,
        AgentStoreError,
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
}

/**
 * The node's mesh, as its own agent sees it: the answer the old control API gave on `/v1/status`.
 *
 * The overlay interface is a kernel fact, so a node whose interface is absent answers `interfaceUp: false` rather than
 * failing: it is running, it just has no overlay yet. `overlayState` says which absence it is (`unconfigured` versus
 * `down`), and `listenPort` is null rather than the default port the node is not listening on. The peers come from the
 * roster, so a peer with no overlay is listed with nulls and `path: "unknown"` instead of disappearing from the answer.
 */
export class NodeStatus extends Context.Service<NodeStatus, NodeStatusShape>()(
    'node-agent/NodeStatus'
) {
    static readonly live = class NodeStatusImpl implements NodeStatusShape {
        status() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const identity = yield* NodeIdentity
                const agents = yield* NodeAgents
                const driver = yield* WireguardDriver
                const credential = yield* SwarmCredential
                const load = (yield* AgentLoad).sample()
                const relay = yield* (yield* RelayMetrics).snapshot()
                const advertised = yield* AdvertisedAddress
                const settings = yield* OverlaySettings

                // An unreadable overlay is an absent one: the node still answers about itself.
                const overlay = parseOverlaySelf(
                    yield* store
                        .secret(OVERLAY_SELF_SECRET)
                        .pipe(Effect.catch(() => Effect.succeed(undefined)))
                )
                const dump = yield* driver.dump()
                const known = yield* agents.known()
                // NET-073: report which peers are planned through a relay, by the same rule the overlay pass used.
                // NET-047: a draining member is not a candidate there, so it is not one here either.
                const candidates = known.flatMap((agent) =>
                    agent.overlay === null || isAgentDraining(agent.labels)
                        ? []
                        : [
                              {
                                  nodeId: agent.nodeId,
                                  meshAddress: agent.overlay.meshAddress,
                                  freshLinks: agent.freshLinks,
                              },
                          ]
                )
                // Read each peer's direct-link state once: the relay decision and the answer both need it.
                const unreachable = new Set<string>()
                for (const agent of known) {
                    if (yield* agents.isUnreachable(agent.nodeId)) {
                        unreachable.add(agent.nodeId)
                    }
                }
                const relayed = new Set<string>()
                for (const agent of known) {
                    if (
                        chooseRelay({
                            selfId: identity.nodeId,
                            targetId: agent.nodeId,
                            targetUnreachable: unreachable.has(agent.nodeId),
                            candidates,
                        }) !== null
                    ) {
                        relayed.add(agent.nodeId)
                    }
                }

                // NET-059: report the settlement the overlay pass makes instead of only applying it — how many salts the
                // first free address took, and whether one was free. Read from the store and the roster, not the kernel:
                // the interface may still hold the previous pass's address, which is exactly what an operator wants to see.
                const storedSalt = Number(
                    yield* store
                        .secret(OVERLAY_SALT_SECRET)
                        .pipe(Effect.catch(() => Effect.succeed(undefined)))
                )
                const admission = admitOverlayAddress(
                    identity.nodeId,
                    Number.isFinite(storedSalt) ? storedSalt : 0,
                    new Map(
                        known.flatMap((agent) =>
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
                )

                const peers: MeshNodeStatusPeer[] = known.map((agent) => {
                    const latestHandshakeAt =
                        agent.overlay === null
                            ? null
                            : (dump?.peers[agent.overlay.wireguardKey]
                                  ?.latestHandshakeAt ?? null)
                    return {
                        nodeId: agent.nodeId,
                        meshAddress: agent.overlay?.meshAddress ?? null,
                        endpoint: agent.overlay?.endpoint ?? null,
                        latestHandshakeAt,
                        path: peerPath(agent.nodeId, latestHandshakeAt, {
                            hasOverlay: agent.overlay !== null,
                            relayed,
                            unreachable,
                        }),
                    }
                })

                return {
                    agentId: identity.nodeId,
                    swarmId: credential.swarmId(),
                    version: nodeAgentVersion(),
                    advertiseAddress: advertised.address,
                    load,
                    relay,
                    interfaceUp: dump !== null,
                    // Three facts, not one boolean: no identity yet, identity without a kernel interface, or both.
                    overlayState:
                        overlay === null
                            ? ('unconfigured' as const)
                            : dump === null
                              ? ('down' as const)
                              : ('up' as const),
                    meshAddress: overlay?.meshAddress ?? null,
                    listenPort: overlay?.listenPort ?? null,
                    // NET-057: what peers are told to dial, and whether it is the address the operator declared. A
                    // declared address that is not in use was refused (it is not this node) or superseded (LAN/reflexive).
                    endpoint: overlay?.endpoint ?? null,
                    declaredAddresses: [...settings.declared],
                    declaredAddressInUse:
                        overlay !== null &&
                        settings.declared.some(
                            (address) =>
                                overlay.endpoint ===
                                `${address}:${String(overlay.listenPort)}`
                        ),
                    overlayAdmission: admission,
                    peers,
                    // F-11: what this node refuses right now, so an operator can see a block that arrived by gossip.
                    blocked: (yield* store.blockEntries())
                        .filter((entry) => entry.blocked)
                        .map((entry) => ({
                            ...entry,
                            approvedBy: [...entry.approvedBy],
                        })),
                }
            })
        }
    }
}
