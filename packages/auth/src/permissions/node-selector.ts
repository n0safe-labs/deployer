import { matchesNodeSelector } from './resource-resolver'

/** One active node from the persisted node inventory (`cluster_nodes`). */
export interface NodeInventoryEntry {
    readonly nodeId: string
    readonly labels?: Readonly<Record<string, string>> | null
}

export type NodeSelectorResolution =
    | { readonly ok: true; readonly nodeIds: readonly string[] }
    | { readonly ok: false; readonly reason: string }

/** A selector is a plain string map; anything else fails closed. */
export function parseNodeSelector(
    value: unknown
): Readonly<Record<string, string>> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null
    const entries: [string, string][] = []
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry !== 'string') return null
        entries.push([key, entry])
    }
    return Object.fromEntries(entries)
}

/**
 * Resolve a `node_selector` against the active node inventory with `matchesNodeSelector`
 * semantics: every selector key present with the same value; an empty selector matches every
 * node; an unlabelled node matches none but an empty selector.
 */
export function resolveNodeSelector(
    selector: unknown,
    nodes: readonly NodeInventoryEntry[]
): NodeSelectorResolution {
    const parsed = parseNodeSelector(selector)
    if (parsed === null)
        return { ok: false, reason: 'node selector is not a string map' }
    const nodeIds = nodes
        .filter(
            (node) =>
                typeof node.nodeId === 'string' &&
                node.nodeId.length > 0 &&
                matchesNodeSelector(node.labels ?? undefined, parsed)
        )
        .map((node) => node.nodeId)
    return { ok: true, nodeIds }
}
