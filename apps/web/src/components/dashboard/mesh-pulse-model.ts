import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'

import { LIVE_MS } from '@/lib/format/presence'
import { formatRelative } from '@/lib/format/time'

/** A node silent for this long is stale, not live — the same window the fleet table uses. */
export const NODE_STALE_MS = LIVE_MS

/** @deprecated Alias kept for existing imports — use `NODE_STALE_MS`. */
export const NODE_STALE_AFTER_MS = NODE_STALE_MS

export type NodeEvidence = 'live' | 'stale' | 'down' | 'unknown'

/**
 * Engine scheduling intent, kept separate from presence: a drained node is
 * still there (live) while accepting no new workloads.
 */
export type NodeScheduling = 'schedulable' | 'drained' | 'paused'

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
            reason: `Last heard from ${formatRelative(lastSeenMs, now)}. Its state may be out of date.${schedulingNote}`,
        }
    }
    return {
        evidence: 'live',
        scheduling,
        lastSeenMs,
        reason: `Heard from ${formatRelative(lastSeenMs, now)}.${schedulingNote}`,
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
