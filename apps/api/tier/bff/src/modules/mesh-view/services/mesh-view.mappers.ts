import type {
    MeshLocal,
    MeshPeer,
    MeshPeerState,
    MeshPeers,
    MeshPeersSource,
    MeshTopology,
    MeshTopologyNode,
} from '@deployer/bff-contracts'
import type {
    NodeAgentNode,
    NodeAgentOverlayAdmission,
    NodeAgentReplica,
    NodeAgentSnapshot,
} from '@deployer/contracts-entities'
import type { IngressState, MeshMemberView } from '@deployer/fleet-contracts'
import { NODE_ID_LABEL } from '@deployer/mesh-client'

/**
 * Pure projections from what the fleet agent reports to what the mesh screens render.
 *
 * Nothing here calls a service. The decisions a screen would otherwise make (is this peer
 * online, which member is this node, what is its busiest replica) are made once, in words,
 * and pinned by the colocated spec.
 */

/** The highest load among one node's replicas; null when it runs none. */
function highestLoad(replicas: readonly NodeAgentReplica[]): number | null {
    return replicas.reduce<number | null>(
        (highest, replica) =>
            highest === null ? replica.load : Math.max(highest, replica.load),
        null
    )
}

/** The replicas one node runs, as the snapshot lists them. */
function replicasOn(
    snapshot: NodeAgentSnapshot,
    nodeId: string
): readonly NodeAgentReplica[] {
    return snapshot.replicas.filter((replica) => replica.nodeId === nodeId)
}

/**
 * How a node is reached now.
 *
 * The overlay member is the only evidence of a live link. This node is always `online`
 * (it is answering the request), a member that left is `offline`, and a node with no
 * member is `unknown` — not `offline`, because nobody said it was gone.
 */
function peerState(
    node: NodeAgentNode,
    member: MeshMemberView | null
): MeshPeerState {
    if (node.isSelf || node.local) return 'online'
    if (member === null) return 'unknown'
    if (member.state === 'left') return 'offline'
    if (member.stale === true) return 'stale'
    return 'online'
}

/** One peer: what the agent says about the node, joined with the overlay link to it. */
export function toMeshPeer(input: {
    readonly node: NodeAgentNode
    readonly replicas: readonly NodeAgentReplica[]
    readonly member: MeshMemberView | null
}): MeshPeer {
    const { node, replicas, member } = input
    return {
        nodeId: node.nodeId,
        address: node.address === '' ? null : node.address,
        local: node.local,
        isSelf: node.isSelf,
        version:
            node.version === undefined || node.version === ''
                ? null
                : node.version,
        replicas: replicas.length,
        load: highestLoad(replicas),
        link: member?.link.path ?? null,
        lastSeenAt: member?.lastSeenAt ?? null,
        latestHandshakeAt: member?.link.latestHandshakeAt ?? null,
        stale: member?.stale ?? false,
        state: peerState(node, member),
    }
}

/**
 * The member behind a node id.
 *
 * The roster names a member by its mesh id; the platform names the node by the UUID its API
 * wrote as the `deployer.node-id` label (see `platformNodeIdOf` in the fleet service). Both
 * are tried, so a node is not shown as `unknown` merely because the two vocabularies differ.
 */
function memberFor(
    members: readonly MeshMemberView[],
    nodeId: string
): MeshMemberView | null {
    return (
        members.find((member) => member.memberId === nodeId) ??
        members.find((member) => member.labels[NODE_ID_LABEL] === nodeId) ??
        null
    )
}

/**
 * The peers screen.
 *
 * Only called for a snapshot the agent answered: `available: false` is a typed failure in the
 * service, never a list with zero peers. The ingress read is the optional half — when it did
 * not answer, `members` is empty, every node is `unknown` unless it is this one, and
 * `notChecked` names `links`.
 */
export function toMeshPeers(input: {
    readonly snapshot: NodeAgentSnapshot
    readonly members: readonly MeshMemberView[]
    readonly health: MeshPeers['health']
    readonly notChecked: readonly MeshPeersSource[]
    readonly generatedAt: string
}): MeshPeers {
    return {
        peers: input.snapshot.nodes.map((node) =>
            toMeshPeer({
                node,
                replicas: replicasOn(input.snapshot, node.nodeId),
                member: memberFor(input.members, node.nodeId),
            })
        ),
        scope: input.snapshot.scope ?? null,
        available: input.snapshot.available !== false,
        health: input.health,
        error: input.snapshot.error ?? null,
        notChecked: [...input.notChecked],
        generatedAt: input.generatedAt,
    }
}

/** One topology node: the agent's node with its replica count and busiest load. */
function toMeshTopologyNode(
    node: NodeAgentNode,
    replicas: readonly NodeAgentReplica[]
): MeshTopologyNode {
    return {
        nodeId: node.nodeId,
        address: node.address === '' ? null : node.address,
        local: node.local,
        isSelf: node.isSelf,
        version:
            node.version === undefined || node.version === ''
                ? null
                : node.version,
        replicas: replicas.length,
        load: highestLoad(replicas),
    }
}

/**
 * One topology frame.
 *
 * An absent `available` means an older fleet that did not report availability: the
 * snapshot itself proves the agent answered, so it is treated as available. Only an
 * explicit `false` is unavailable — never an empty swarm.
 */
export function toMeshTopology(snapshot: NodeAgentSnapshot): MeshTopology {
    return {
        generatedAt: snapshot.generatedAt,
        nodes: snapshot.nodes.map((node) =>
            toMeshTopologyNode(node, replicasOn(snapshot, node.nodeId))
        ),
        replicas: snapshot.replicas.map((replica) => ({
            service: replica.service,
            replicaId: replica.replicaId,
            nodeId: replica.nodeId,
            load: replica.load,
            keys: replica.keys,
        })),
        available: snapshot.available ?? true,
        error: snapshot.error ?? null,
        ...(snapshot.scope === undefined ? {} : { scope: snapshot.scope }),
    }
}

/**
 * This node's screen: the agent's own node, its overlay admission, and the ingress mesh slice.
 *
 * `mesh` is null when the ingress read did not answer, and `meshError` says why: a missing
 * slice is a source that was not read, not a node with no mesh.
 */
export function toMeshLocal(input: {
    readonly node: NodeAgentNode
    readonly overlay: NodeAgentOverlayAdmission | null
    readonly mesh: IngressState['mesh'] | null
    readonly meshError: string | null
}): MeshLocal {
    const mesh = input.mesh
    return {
        node: input.node,
        overlay: input.overlay,
        mesh:
            mesh === null
                ? null
                : {
                      available: mesh.available,
                      health: mesh.health ?? null,
                      interfaceUp: mesh.interfaceUp,
                      address: mesh.address,
                      listenPort: mesh.listenPort,
                      lastGossipAt: mesh.lastGossipAt,
                      lastError: mesh.lastError,
                  },
        meshError: input.meshError,
    }
}
