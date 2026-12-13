/**
 * Which nodes a screen is looking at. Static for now: the page-wide scope is always the whole
 * fleet. The mesh scope contract does not expose `scope/nodeIds` yet, so no screen narrows it.
 */

import { FleetNodesNodeId } from '@/routes'

export type NodeScope =
    { kind: 'all' } | { kind: 'node'; id: string; name: string }

export const ALL_NODES_SCOPE: NodeScope = { kind: 'all' }

/** The word for the scope: "All nodes" or the node's name. */
export function scopeLabel(scope: NodeScope): string {
    return scope.kind === 'all' ? 'All nodes' : scope.name
}

/** The sentence behind the scope, for a title or a tooltip. */
export function scopeDescription(scope: NodeScope): string {
    return scope.kind === 'all'
        ? 'Every node in the fleet'
        : `Only ${scope.name}`
}

/** The page that shows the scope; the whole fleet has no narrower page, so null. */
export function scopeHref(scope: NodeScope): string | null {
    return scope.kind === 'all' ? null : FleetNodesNodeId({ nodeId: scope.id })
}
