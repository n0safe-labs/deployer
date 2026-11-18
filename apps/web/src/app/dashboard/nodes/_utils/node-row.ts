import type { CapacityLedger } from './capacity'
import type { LifecycleNode } from './node-lifecycle-guard'
import type { NodeMetrics } from './node-metrics'
import type { NodeStatus } from './node-status'

/** One registered node, with every fact the fleet surfaces read. */
export interface NodeRow {
    nodeId: string
    displayName: string | null
    /** Registry status, kept only as evidence for a revoked record. */
    registryStatus: string
    serverUrl: string
    lastSeenAt: string | null
    swarmNodeId: string | null
    status: NodeStatus
    ledger: CapacityLedger
    metrics: NodeMetrics | null
    /** The Swarm node behind this registry row, when the engine knows one. */
    lifecycle: LifecycleNode | null
}

export function nodeLabel(row: {
    displayName: string | null
    nodeId: string
}): string {
    return row.displayName === null || row.displayName === ''
        ? row.nodeId.slice(0, 8)
        : row.displayName
}

export type PresenceFilter = '' | 'live' | 'stale' | 'down' | 'drained'

/** The fleet chips, in one place so counts and rows use the same predicate. */
export const PRESENCE_FILTERS: readonly {
    id: PresenceFilter
    label: string
}[] = [
    { id: '', label: 'All' },
    { id: 'live', label: 'Live' },
    { id: 'stale', label: 'Stale' },
    { id: 'down', label: 'Down' },
    { id: 'drained', label: 'Drained' },
]

export function matchesPresence(
    row: NodeRow,
    filter: PresenceFilter
): boolean {
    switch (filter) {
        case '':
            return true
        case 'live':
            return (
                row.status.presence === 'online' ||
                row.status.presence === 'this-node'
            )
        case 'stale':
            return row.status.presence === 'stale'
        case 'down':
            return row.status.presence === 'offline'
        case 'drained':
            return (
                row.status.scheduling === 'drained' ||
                row.status.scheduling === 'paused'
            )
    }
}

export function presenceCounts(
    rows: readonly NodeRow[]
): Record<PresenceFilter, number> {
    const counts: Record<PresenceFilter, number> = {
        '': rows.length,
        live: 0,
        stale: 0,
        down: 0,
        drained: 0,
    }
    for (const row of rows) {
        if (matchesPresence(row, 'live')) counts.live += 1
        if (matchesPresence(row, 'stale')) counts.stale += 1
        if (matchesPresence(row, 'down')) counts.down += 1
        if (matchesPresence(row, 'drained')) counts.drained += 1
    }
    return counts
}

export type NodeSortKey = 'risk' | 'node' | 'seen' | 'headroom'

export function sortNodeRows(
    rows: readonly NodeRow[],
    sort: string
): readonly NodeRow[] {
    const [key = 'risk', direction = 'asc'] = sort.split('.')
    const dir = direction === 'desc' ? -1 : 1
    const headroom = (row: NodeRow) =>
        row.ledger.headroom.cpuMillicores ?? Number.POSITIVE_INFINITY
    const seen = (row: NodeRow) =>
        row.lastSeenAt === null
            ? Number.NEGATIVE_INFINITY
            : Date.parse(row.lastSeenAt)
    return [...rows].sort((a, b) => {
        switch (key as NodeSortKey) {
            case 'node':
                return dir * nodeLabel(a).localeCompare(nodeLabel(b))
            case 'seen':
                return dir * ((seen(a) || 0) - (seen(b) || 0))
            case 'headroom':
                return dir * (headroom(a) - headroom(b))
            case 'risk':
            default:
                return (
                    dir * (a.status.rank - b.status.rank) ||
                    (seen(b) || 0) - (seen(a) || 0)
                )
        }
    })
}
