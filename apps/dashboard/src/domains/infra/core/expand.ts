import type {
    EdgeKind,
    Expansion,
    InfraEdge,
    InfraFilters,
    InfraGraph,
    InfraKind,
    InfraNode,
    InfraStatus,
} from '../types'

/**
 * From the whole graph to what is on screen.
 *
 * A company's graph has thousands of nodes; nobody reads that. The view starts closed (just the
 * organization's projects) and the person opens what they care about. Opening a container shows
 * its children. Everything that connected to something now hidden is LIFTED to the nearest
 * visible ancestor and merged: ten services in a closed "staging" environment calling one
 * database become one edge from "staging" to the database labelled "10 links". Open staging and
 * the ten edges reappear. The same rule makes filters safe: a hidden kind never leaves a dangling
 * line.
 */

export interface VisibleNode {
    node: InfraNode
    expanded: boolean
    /** Children that exist (after filters), whether or not they are shown. */
    childCount: number
    /** Children currently drawn. */
    children: VisibleNode[]
    depth: number
    /** How many nodes of each kind sit below this one, shown or not: "3 services, 1 database". */
    below: Partial<Record<InfraKind, number>>
    /** The worst status below (or at) this node: a closed environment still shows that something in it is failing. */
    worst: InfraStatus
    events: number
}

export interface VisibleEdge {
    id: string
    from: string
    to: string
    kind: EdgeKind
    label: string
    count: number
    crossEnv: boolean
    crossProject: boolean
    external: boolean
}

export interface VisibleGraph {
    roots: VisibleNode[]
    byId: Map<string, VisibleNode>
    edges: VisibleEdge[]
    /** Ids that matched the search, for highlighting. */
    matches: Set<string>
    hiddenByFilters: number
}

const STATUS_RANK: Record<InfraStatus, number> = {
    fault: 4,
    motion: 3,
    live: 2,
    idle: 1,
    unknown: 0,
}

export function worseOf(a: InfraStatus, b: InfraStatus): InfraStatus {
    return STATUS_RANK[a] >= STATUS_RANK[b] ? a : b
}

export function indexChildren(
    nodes: readonly InfraNode[]
): Map<string | null, InfraNode[]> {
    const byParent = new Map<string | null, InfraNode[]>()
    for (const node of nodes)
        byParent.set(node.parentId, [
            ...(byParent.get(node.parentId) ?? []),
            node,
        ])
    return byParent
}

export function ancestorsOf(
    nodes: ReadonlyMap<string, InfraNode>,
    id: string
): InfraNode[] {
    const out: InfraNode[] = []
    let current = nodes.get(id)?.parentId ?? null
    const guard = new Set<string>()
    while (current !== null && !guard.has(current)) {
        guard.add(current)
        const parent = nodes.get(current)
        if (!parent) break
        out.push(parent)
        current = parent.parentId
    }
    return out
}

function isCrossing(edge: InfraEdge): boolean {
    return edge.crossEnv || edge.crossProject || edge.external
}

/** Which nodes the filters allow, and which matched the search. */
export function allowedNodes(
    graph: InfraGraph,
    filters: InfraFilters
): { allowed: Set<string>; matches: Set<string> } {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const allowed = new Set<string>()
    for (const node of graph.nodes) {
        if (!filters.kinds.includes(node.kind) && node.kind !== 'organization')
            continue
        if (node.envKind !== null && !filters.envKinds.includes(node.envKind))
            continue
        if (!filters.showPreviews && node.previewId !== null) continue
        if (!filters.showPlatform && node.scope === 'platform') continue
        if (!filters.showExternal && node.scope === 'external') continue
        allowed.add(node.id)
    }
    const matches = new Set<string>()
    const query = filters.query.trim().toLowerCase()
    if (query !== '') {
        for (const node of graph.nodes) {
            if (
                allowed.has(node.id) &&
                `${node.label} ${node.sublabel}`.toLowerCase().includes(query)
            )
                matches.add(node.id)
        }
        const keep = new Set<string>(matches)
        for (const id of matches)
            for (const ancestor of ancestorsOf(byId, id)) keep.add(ancestor.id)
        for (const id of [...allowed]) if (!keep.has(id)) allowed.delete(id)
    }
    if (filters.onlyCrossings) {
        const keep = new Set<string>()
        for (const edge of graph.edges) {
            if (!isCrossing(edge)) continue
            for (const end of [edge.from, edge.to]) {
                keep.add(end)
                for (const ancestor of ancestorsOf(byId, end))
                    keep.add(ancestor.id)
            }
        }
        for (const id of [...allowed]) if (!keep.has(id)) allowed.delete(id)
    }
    return { allowed, matches }
}

/**
 * The ids to open so that every match is visible: all ancestors of every matching node. The
 * screen merges this into its expansion state when the search changes.
 */
export function expansionForMatches(
    graph: InfraGraph,
    matches: ReadonlySet<string>
): Set<string> {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const open = new Set<string>()
    for (const id of matches)
        for (const ancestor of ancestorsOf(byId, id)) open.add(ancestor.id)
    return open
}

export function visibleGraph(
    graph: InfraGraph,
    expansion: Expansion,
    filters: InfraFilters
): VisibleGraph {
    const { allowed, matches } = allowedNodes(graph, filters)
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    // Children are grouped under their nearest ALLOWED ancestor, so hiding a kind never orphans its children.
    const effectiveParent = (node: InfraNode): string | null => {
        let current = node.parentId
        const guard = new Set<string>()
        while (
            current !== null &&
            !allowed.has(current) &&
            !guard.has(current)
        ) {
            guard.add(current)
            current = byId.get(current)?.parentId ?? null
        }
        return current
    }
    const children = new Map<string | null, InfraNode[]>()
    for (const node of graph.nodes) {
        if (!allowed.has(node.id)) continue
        const parent = effectiveParent(node)
        children.set(parent, [...(children.get(parent) ?? []), node])
    }

    const eventsByNode = new Map<string, number>()
    for (const event of graph.events)
        eventsByNode.set(
            event.nodeId,
            (eventsByNode.get(event.nodeId) ?? 0) + 1
        )

    const visibleById = new Map<string, VisibleNode>()
    const build = (node: InfraNode, depth: number): VisibleNode => {
        const kids = children.get(node.id) ?? []
        const expanded = expansion.has(node.id) && kids.length > 0
        // Summaries cover the whole subtree, drawn or not.
        const below: Partial<Record<InfraKind, number>> = {}
        let worst: InfraStatus = node.status
        let events = eventsByNode.get(node.id) ?? 0
        const summarise = (parentId: string) => {
            for (const child of children.get(parentId) ?? []) {
                below[child.kind] = (below[child.kind] ?? 0) + 1
                worst = worseOf(worst, child.status)
                events += eventsByNode.get(child.id) ?? 0
                summarise(child.id)
            }
        }
        summarise(node.id)
        const visible: VisibleNode = {
            node,
            expanded,
            childCount: kids.length,
            children: [],
            depth,
            below,
            worst,
            events,
        }
        visibleById.set(node.id, visible)
        if (expanded)
            visible.children = kids.map((child) => build(child, depth + 1))
        return visible
    }
    const roots = (children.get(null) ?? []).map((node) => build(node, 0))

    // The representative of any node: itself if drawn, else its nearest drawn ancestor.
    const represent = (id: string): string | null => {
        if (!allowed.has(id)) return null
        let current: string | null = id
        const guard = new Set<string>()
        while (
            current !== null &&
            !visibleById.has(current) &&
            !guard.has(current)
        ) {
            guard.add(current)
            const node = byId.get(current)
            if (!node) return null
            current = effectiveParent(node)
        }
        return current
    }

    const merged = new Map<string, VisibleEdge>()
    for (const edge of graph.edges) {
        if (filters.onlyCrossings && !isCrossing(edge)) continue
        const from = represent(edge.from)
        const to = represent(edge.to)
        if (from === null || to === null || from === to) continue
        const key = `${edge.kind}|${from}|${to}`
        const existing = merged.get(key)
        if (existing) {
            existing.count += 1
            existing.label = `${String(existing.count)} links`
            existing.crossEnv = existing.crossEnv || edge.crossEnv
            existing.crossProject = existing.crossProject || edge.crossProject
            existing.external = existing.external || edge.external
        } else {
            merged.set(key, {
                id: key,
                from,
                to,
                kind: edge.kind,
                label: edge.label,
                count: 1,
                crossEnv: edge.crossEnv,
                crossProject: edge.crossProject,
                external: edge.external,
            })
        }
    }

    return {
        roots,
        byId: visibleById,
        edges: [...merged.values()],
        matches,
        hiddenByFilters: graph.nodes.length - allowed.size,
    }
}

// ── expansion helpers the screen calls ───────────────────────────────────────

export function toggle(expansion: Expansion, id: string): Set<string> {
    const next = new Set(expansion)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
}

/** Open a node and every container above it, so it is on screen. */
export function reveal(
    graph: InfraGraph,
    expansion: Expansion,
    id: string
): Set<string> {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const next = new Set(expansion)
    for (const ancestor of ancestorsOf(byId, id)) next.add(ancestor.id)
    return next
}

/** Open everything down to `depth` levels below the roots (0 = closed, the starting view). */
export function expandToDepth(graph: InfraGraph, depth: number): Set<string> {
    const children = indexChildren(graph.nodes)
    const open = new Set<string>()
    const walk = (id: string, level: number) => {
        if (level >= depth) return
        if ((children.get(id) ?? []).length === 0) return
        open.add(id)
        for (const child of children.get(id) ?? []) walk(child.id, level + 1)
    }
    for (const root of children.get(null) ?? []) walk(root.id, 0)
    return open
}

export function collapseAll(): Set<string> {
    return new Set()
}
