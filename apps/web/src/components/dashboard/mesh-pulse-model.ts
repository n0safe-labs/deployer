import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'

/** A node silent for this long is stale, not live. One threshold for every surface. */
export const NODE_STALE_MS = 5 * 60 * 1000

/** @deprecated Alias kept for existing imports — use `NODE_STALE_MS`. */
export const NODE_STALE_AFTER_MS = NODE_STALE_MS

export type NodeEvidence = 'live' | 'stale' | 'down' | 'unknown'

/**
 * Engine scheduling intent, kept separate from presence: a drained node is
 * still there (live) while accepting no new workloads.
 */
export type NodeScheduling = 'schedulable' | 'drained' | 'paused'

/** Compact "3 min ago" — the absolute time belongs in a `title`. */
export function formatAgo(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000))
    if (seconds < 45) return 'just now'
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return `${String(minutes)} min ago`
    const hours = Math.round(minutes / 60)
    if (hours < 48) return `${String(hours)} h ago`
    return `${String(Math.round(hours / 24))} d ago`
}

export interface NodeHealth {
    evidence: NodeEvidence
    /** Engine scheduling intent — independent of whether the node is present. */
    scheduling: NodeScheduling
    /** Epoch ms of the last sign of life, when the API reported one. */
    lastSeenMs: number | null
    /** Human sentence for tooltips: why this node is shown the way it is. */
    reason: string
}

/**
 * Derive a node's status from evidence, never from the registry flag alone:
 * an "active" row last seen days ago is stale, not healthy. Drain/pause are
 * scheduling facts and do not change presence.
 */
export function deriveNodeHealth(
    node: Pick<
        ClusterNodeInventoryRow,
        'state' | 'availability' | 'lastSeenAt' | 'lastHeartbeatAt'
    >,
    now: number
): NodeHealth {
    const stamp = node.lastSeenAt ?? node.lastHeartbeatAt
    const parsed = stamp ? Date.parse(stamp) : Number.NaN
    const lastSeenMs = Number.isNaN(parsed) ? null : parsed

    const scheduling: NodeScheduling =
        node.availability === 'drain'
            ? 'drained'
            : node.availability === 'pause'
              ? 'paused'
              : 'schedulable'
    const schedulingNote =
        scheduling === 'drained'
            ? ' Drained: accepts no new workloads.'
            : scheduling === 'paused'
              ? ' Paused: scheduling is suspended.'
              : ''

    if (node.state === 'down') {
        return {
            evidence: 'down',
            scheduling,
            lastSeenMs,
            reason: `The cluster reports this node as down.${schedulingNote}`,
        }
    }
    if (lastSeenMs === null) {
        return {
            evidence: 'unknown',
            scheduling,
            lastSeenMs,
            reason: `No heartbeat has been recorded for this node yet.${schedulingNote}`,
        }
    }
    const age = now - lastSeenMs
    if (age > NODE_STALE_MS) {
        return {
            evidence: 'stale',
            scheduling,
            lastSeenMs,
            reason: `Last heard from ${formatAgo(age)}. Its state may be out of date.${schedulingNote}`,
        }
    }
    return {
        evidence: 'live',
        scheduling,
        lastSeenMs,
        reason: `Heard from ${formatAgo(age)}.${schedulingNote}`,
    }
}

export interface PulseSummary {
    total: number
    live: number
    stale: number
    down: number
    unknown: number
    managers: number
}

export function summarizePulse(
    nodes: readonly ClusterNodeInventoryRow[],
    now: number
): PulseSummary {
    const summary: PulseSummary = {
        total: nodes.length,
        live: 0,
        stale: 0,
        down: 0,
        unknown: 0,
        managers: 0,
    }
    for (const node of nodes) {
        summary[deriveNodeHealth(node, now).evidence] += 1
        if (node.swarmRole === 'manager') summary.managers += 1
    }
    return summary
}
