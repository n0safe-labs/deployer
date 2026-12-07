import type { FleetNode } from '@deployer/bff-contracts'
import type { SortState } from '@deployer/ui/dashboard'

/** The chips above the node table. One predicate each, so counts and rows agree. */
export const PRESENCE_FILTERS = [
    'all',
    'live',
    'stale',
    'down',
    'drained',
] as const
export type PresenceFilter = (typeof PRESENCE_FILTERS)[number]

export const PRESENCE_FILTER_LABEL: Record<PresenceFilter, string> = {
    all: 'All',
    live: 'Live',
    stale: 'Stale',
    down: 'Down',
    drained: 'Drained',
}

export function matchesPresence(
    node: FleetNode,
    filter: PresenceFilter
): boolean {
    switch (filter) {
        case 'all':
            return true
        case 'live':
            return node.presence === 'online' || node.presence === 'this-node'
        case 'stale':
            return node.presence === 'stale'
        case 'down':
            return node.presence === 'offline'
        case 'drained':
            return node.scheduling === 'drained' || node.scheduling === 'paused'
    }
}

export function presenceCounts(
    nodes: readonly FleetNode[]
): Record<PresenceFilter, number> {
    const counts: Record<PresenceFilter, number> = {
        all: nodes.length,
        live: 0,
        stale: 0,
        down: 0,
        drained: 0,
    }
    for (const node of nodes) {
        for (const filter of PRESENCE_FILTERS) {
            if (filter !== 'all' && matchesPresence(node, filter))
                counts[filter] += 1
        }
    }
    return counts
}

/** Committed CPU as a share of the ceiling; null without a ceiling or without a ledger. */
export function committedShare(node: FleetNode): number | null {
    if (
        node.ceilingCpuMillicores === null ||
        node.ceilingCpuMillicores <= 0 ||
        node.committedCpuMillicores === null
    )
        return null
    return node.committedCpuMillicores / node.ceilingCpuMillicores
}

/**
 * Filter by chip and by text, then apply the column sort. With no sort the server's order (riskiest
 * first) is kept. Missing values sort last in both directions: an unread value is not the smallest.
 */
export function viewNodes(
    nodes: readonly FleetNode[],
    view: { q: string; presence: PresenceFilter; sort: SortState | null }
): FleetNode[] {
    const q = view.q.trim().toLowerCase()
    const filtered = nodes.filter(
        (node) =>
            matchesPresence(node, view.presence) &&
            (q === '' ||
                node.name.toLowerCase().includes(q) ||
                node.id.toLowerCase().includes(q) ||
                (node.hostname ?? '').toLowerCase().includes(q))
    )
    const sort = view.sort
    if (sort === null) return filtered
    const dir = sort.direction === 'desc' ? -1 : 1
    const value = (node: FleetNode): string | number | null => {
        switch (sort.id) {
            case 'name':
                return node.name.toLowerCase()
            case 'seen':
                return node.lastSeenAt === null
                    ? null
                    : Date.parse(node.lastSeenAt)
            case 'committed':
                return committedShare(node)
            default:
                return null
        }
    }
    return [...filtered].sort((a, b) => {
        const av = value(a)
        const bv = value(b)
        if (av === null && bv === null) return 0
        if (av === null) return 1
        if (bv === null) return -1
        if (av < bv) return -1 * dir
        if (av > bv) return 1 * dir
        return 0
    })
}
