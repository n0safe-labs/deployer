import type {
    MeshPeer,
    MeshTopology,
    MeshTopologyNode,
    MeshTopologyReplica,
} from '@deployer/bff-contracts'
import type { NodeAgentLookupResult } from '@deployer/contracts-entities'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The Mesh screen's pure model: where the topology draws each member, what a snapshot means,
 * and the words for a peer state and a lookup. No fetching, so it has a spec instead of a page.
 */

// ─── Topology layout ────────────────────────────────────────────────────────

/** A fixed canvas keeps the picture stable as members come and go. */
const WIDTH = 760
const HEIGHT = 500
const CENTER_X = WIDTH / 2
const CENTER_Y = 230
const MIN_RADIUS = 110
const MAX_RADIUS = 170
const RADIUS_STEP = 18

export interface MeshTopologyPoint {
    nodeId: string
    x: number
    y: number
    replicas: number
    load: number | null
}

export interface MeshTopologyEdge {
    from: string
    to: string
}

export interface MeshTopologyLayout {
    nodes: MeshTopologyPoint[]
    edges: MeshTopologyEdge[]
    width: number
    height: number
}

function radiusFor(count: number): number {
    if (count <= 1) return 0
    return Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, count * RADIUS_STEP))
}

function round(value: number): number {
    return Math.round(value * 10) / 10
}

function edgeKey(from: string, to: string): string {
    return from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`
}

/**
 * The members on a circle, each joined to the node that answered (a star), or to the next
 * member when no node claims to be self. Deterministic by input order; never NaN, never an
 * edge that names a node the layout does not draw.
 */
export function layoutMeshTopology(input: {
    nodes: readonly MeshTopologyNode[]
    replicas: readonly MeshTopologyReplica[]
}): MeshTopologyLayout {
    const count = input.nodes.length
    const radius = radiusFor(count)
    const nodes = input.nodes.map((node, index) => {
        const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(1, count)
        return {
            nodeId: node.nodeId,
            x: round(CENTER_X + radius * Math.cos(angle)),
            y: round(CENTER_Y + radius * Math.sin(angle)),
            replicas: node.replicas,
            load: node.load,
        }
    })

    const ids = new Set(nodes.map((node) => node.nodeId))
    const self = input.nodes.find((node) => node.isSelf) ?? null
    const pairs: (readonly [string, string])[] = []
    if (self !== null) {
        for (const node of input.nodes) {
            if (node.nodeId !== self.nodeId) {
                pairs.push([self.nodeId, node.nodeId])
            }
        }
    } else {
        for (let index = 0; index < count - 1; index += 1) {
            const from = input.nodes[index]
            const to = input.nodes[index + 1]
            if (from !== undefined && to !== undefined) {
                pairs.push([from.nodeId, to.nodeId])
            }
        }
    }

    const seen = new Set<string>()
    const edges: MeshTopologyEdge[] = []
    for (const [from, to] of pairs) {
        if (from === to || !ids.has(from) || !ids.has(to)) continue
        const key = edgeKey(from, to)
        if (seen.has(key)) continue
        seen.add(key)
        edges.push({ from, to })
    }

    return { nodes, edges, width: WIDTH, height: HEIGHT }
}

// ─── Snapshot state ─────────────────────────────────────────────────────────

export type MeshTopologyState =
    'loading' | 'unavailable' | 'empty' | 'healthy' | 'degraded'

/**
 * Available and at least one member with no replicas beside one that runs replicas is
 * degraded; an unavailable snapshot is never "empty", and no snapshot is loading.
 */
export function topologyState(
    snapshot: MeshTopology | null
): MeshTopologyState {
    if (snapshot === null) return 'loading'
    if (!snapshot.available) return 'unavailable'
    if (snapshot.nodes.length === 0) return 'empty'
    const idle = snapshot.nodes.filter((node) => node.replicas === 0).length
    return idle > 0 && idle < snapshot.nodes.length ? 'degraded' : 'healthy'
}

// ─── Peer words ─────────────────────────────────────────────────────────────

/**
 * The tone the shared design system has for each state. `stale` is quiet (the node still
 * answers), `offline` is the only fault, and `unknown` makes no claim either way.
 */
export function peerStateTone(state: MeshPeer['state']): Tone {
    switch (state) {
        case 'online':
            return 'live'
        case 'stale':
            return 'idle'
        case 'offline':
            return 'fault'
        case 'unknown':
            return 'idle'
    }
}

export function peerStateWord(state: MeshPeer['state']): string {
    switch (state) {
        case 'online':
            return 'Online'
        case 'stale':
            return 'Stale'
        case 'offline':
            return 'Offline'
        case 'unknown':
            return 'Unknown'
    }
}

// ─── Lookup words ───────────────────────────────────────────────────────────

type LookupReason = NonNullable<NodeAgentLookupResult['reason']>

/** Why the agent picked a replica, as the clause the lookup sentence completes. */
export const LOOKUP_REASON_WORDS: Readonly<Record<LookupReason, string>> = {
    'key-holder': 'it holds the key',
    'local-node': 'it is this node',
    affinity: 'the caller is pinned to it',
    'least-loaded': 'it holds the fewest keys',
}

export interface LookupSentenceInput extends NodeAgentLookupResult {
    /** What was asked for; the miss reply carries no replica to name it. */
    service: string
    /** The key, when the lookup had one. */
    key?: string | null
}

/** One sentence for the lookup answer: where it went and why, or that no replica holds it. */
export function lookupSentence(input: LookupSentenceInput): string {
    const replica = input.replica
    if (!input.found || replica === null) {
        return input.key === null || input.key === undefined || input.key === ''
            ? `No replica serves ${input.service}`
            : `No replica holds ${input.service}/${input.key}`
    }
    const service = replica.service === '' ? input.service : replica.service
    return input.reason === null
        ? `Sent to ${service} on ${replica.nodeId}.`
        : `Sent to ${service} on ${replica.nodeId} because ${LOOKUP_REASON_WORDS[input.reason]}.`
}
