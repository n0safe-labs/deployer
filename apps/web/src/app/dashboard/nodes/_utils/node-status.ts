/**
 * One machine, one state word.
 *
 * Presence, scheduling and risk order for a node come from this file only. The
 * registry keeps every node that ever joined and its `status`/`healthy` flags
 * describe the registry row, not the machine — a node dead for days still reads
 * `active`. Presence therefore comes from evidence (mesh membership, engine
 * state, `lastSeenAt`); drain/pause are scheduling facts beside it, never folded
 * into "drained" or "down".
 */
import type {
    NodePresence,
    NodeScheduling,
} from '@/components/dashboard/status/vocabulary'
import { LIVE_MS, STALE_MS } from '@/lib/format/presence'

export type { NodePresence, NodeScheduling }

/** A node that reported this recently counts as connected (heartbeats are far more frequent). */
export const NODE_ONLINE_WINDOW_MS = LIVE_MS
/** Beyond this silence a node is considered gone rather than late. */
export const NODE_STALE_WINDOW_MS = STALE_MS

/** The registry row, reduced to what decides presence. */
export interface RegistryFacts {
    nodeId: string
    status?: string
    lastSeenAt?: string | null
}

/** The engine's own facts for the same machine, when the Swarm inventory answered. */
export interface EngineFacts {
    state?: 'active' | 'down'
    availability?: 'active' | 'pause' | 'drain'
}

export interface NodeStatus {
    presence: NodePresence
    /** `null` when the Swarm inventory could not be read: unknown, not schedulable. */
    scheduling: NodeScheduling | null
    /** The registry recorded the node as removed: a record, not an incident. */
    revoked: boolean
    /** Risk rank used by the fleet's default order: lower is more urgent. */
    rank: number
}

export function nodeScheduling(
    engine: EngineFacts | null | undefined
): NodeScheduling | null {
    if (engine == null) return null
    if (engine.availability === 'drain') return 'drained'
    if (engine.availability === 'pause') return 'paused'
    return 'schedulable'
}

/**
 * Presence for one node. A revoked registry row is offline; the engine's `down`
 * state is offline even when the mesh still lists the peer (the daemon cannot
 * take work); `pause` and `drain` never change presence.
 */
export function nodeStatus(input: {
    registry: RegistryFacts
    engine?: EngineFacts | null
    now: number
    liveIds: ReadonlySet<string>
    localNodeId?: string | null
}): NodeStatus {
    const { registry, engine, now, liveIds, localNodeId } = input
    const scheduling = nodeScheduling(engine)
    const revoked = registry.status === 'revoked'

    let presence: NodePresence
    if (revoked) presence = 'offline'
    else if (engine?.state === 'down') presence = 'offline'
    else if (localNodeId != null && registry.nodeId === localNodeId)
        presence = 'this-node'
    else if (liveIds.has(registry.nodeId)) presence = 'online'
    else {
        const seen =
            registry.lastSeenAt === null || registry.lastSeenAt === undefined
                ? Number.NaN
                : Date.parse(registry.lastSeenAt)
        if (Number.isNaN(seen)) presence = 'offline'
        else if (now - seen <= NODE_ONLINE_WINDOW_MS) presence = 'online'
        else if (now - seen <= NODE_STALE_WINDOW_MS) presence = 'stale'
        else presence = 'offline'
    }

    return {
        presence,
        scheduling,
        revoked,
        rank: riskRank(presence, scheduling, localNodeId === registry.nodeId),
    }
}

/**
 * Risk order, the fleet's default: down first, then stale, then a node that
 * accepts no new work, then a healthy member, and this console's own node last
 * (it is the one machine that cannot be moved from here).
 */
function riskRank(
    presence: NodePresence,
    scheduling: NodeScheduling | null,
    isLocal: boolean
): number {
    if (presence === 'offline') return 0
    if (presence === 'stale') return 1
    if (scheduling === 'drained' || scheduling === 'paused') return 2
    return isLocal ? 4 : 3
}

export function compareNodeRisk(
    a: { status: NodeStatus; lastSeenAt?: string | null },
    b: { status: NodeStatus; lastSeenAt?: string | null }
): number {
    const byRisk = a.status.rank - b.status.rank
    if (byRisk !== 0) return byRisk
    const seenA = a.lastSeenAt == null ? 0 : Date.parse(a.lastSeenAt)
    const seenB = b.lastSeenAt == null ? 0 : Date.parse(b.lastSeenAt)
    return (Number.isNaN(seenB) ? 0 : seenB) - (Number.isNaN(seenA) ? 0 : seenA)
}

/** Ids of the nodes whose agents are in the swarm right now. */
export function liveNodeIds(
    members: readonly { nodeId: string }[]
): Set<string> {
    return new Set(members.map((member) => member.nodeId))
}
