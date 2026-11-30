import type { InfraEdge, InfraEvent, InfraGraph, InfraNode, InfraStatus } from './types'

/**
 * Front-end edits to the graph.
 *
 * The graph is assembled from real rows plus derived topology data, and there is no server-side
 * graph endpoint yet. Until there is, a screen can still be *used*: an edit is kept here, applied
 * on top of the built graph, and clearly marked as preview. Nothing in this file calls an API.
 *
 * Deleting a container hides its whole subtree. Edges with a hidden end disappear; edges between
 * two visible nodes survive. Added nodes and edges are ordinary graph values, so the canvas, the
 * inspector, search and the findings all see them without knowing where they came from.
 */

export interface NodePatch {
    label?: string
    sublabel?: string
    status?: InfraStatus
    meta?: Record<string, string>
}

export interface GraphEditsState {
    /** Node ids removed from the view; their descendants go with them. */
    hidden: readonly string[]
    /** In-place changes, keyed by node id. */
    patches: Readonly<Record<string, NodePatch>>
    addedNodes: readonly InfraNode[]
    addedEdges: readonly InfraEdge[]
}

export const EMPTY_EDITS: GraphEditsState = {
    hidden: [],
    patches: {},
    addedNodes: [],
    addedEdges: [],
}

export function hasEdits(edits: GraphEditsState): boolean {
    return (
        edits.hidden.length > 0 ||
        Object.keys(edits.patches).length > 0 ||
        edits.addedNodes.length > 0 ||
        edits.addedEdges.length > 0
    )
}

/** Every id hidden directly or because one of its ancestors was hidden. */
function hiddenIds(graph: InfraGraph, hidden: readonly string[]): Set<string> {
    const out = new Set<string>(hidden)
    if (hidden.length === 0) return out
    let grew = true
    while (grew) {
        grew = false
        for (const node of graph.nodes) {
            if (node.parentId !== null && out.has(node.parentId) && !out.has(node.id)) {
                out.add(node.id)
                grew = true
            }
        }
    }
    return out
}

export function applyGraphEdits(graph: InfraGraph, edits: GraphEditsState): InfraGraph {
    if (!hasEdits(edits)) return graph

    const hidden = hiddenIds(graph, edits.hidden)
    const nodes: InfraNode[] = []
    for (const node of graph.nodes) {
        if (hidden.has(node.id)) continue
        const patch = edits.patches[node.id]
        if (patch === undefined) {
            nodes.push(node)
            continue
        }
        nodes.push({
            ...node,
            ...(patch.label === undefined ? {} : { label: patch.label }),
            ...(patch.sublabel === undefined ? {} : { sublabel: patch.sublabel }),
            ...(patch.status === undefined ? {} : { status: patch.status }),
            meta: { ...node.meta, ...(patch.meta ?? {}) },
        })
    }

    const present = new Set(nodes.map((node) => node.id))
    for (const node of edits.addedNodes) {
        if (present.has(node.id)) continue
        if (node.parentId !== null && !present.has(node.parentId)) continue
        nodes.push(node)
        present.add(node.id)
    }

    const edgeIds = new Set(graph.edges.map((edge) => edge.id))
    const edges: InfraEdge[] = graph.edges.filter(
        (edge) => present.has(edge.from) && present.has(edge.to)
    )
    for (const edge of edits.addedEdges) {
        if (edgeIds.has(edge.id)) continue
        if (!present.has(edge.from) || !present.has(edge.to)) continue
        edges.push(edge)
        edgeIds.add(edge.id)
    }

    const events: InfraEvent[] = graph.events.filter((event) => present.has(event.nodeId))
    return { nodes, edges, events }
}

export function withHidden(edits: GraphEditsState, id: string): GraphEditsState {
    if (edits.hidden.includes(id)) return edits
    return {
        ...edits,
        hidden: [...edits.hidden, id],
        patches: Object.fromEntries(
            Object.entries(edits.patches).filter(([nodeId]) => nodeId !== id)
        ),
        addedNodes: edits.addedNodes.filter((node) => node.id !== id),
        addedEdges: edits.addedEdges.filter((edge) => edge.from !== id && edge.to !== id),
    }
}

export function withPatch(
    edits: GraphEditsState,
    id: string,
    patch: NodePatch
): GraphEditsState {
    const existing = edits.patches[id] ?? {}
    return {
        ...edits,
        patches: { ...edits.patches, [id]: { ...existing, ...patch } },
    }
}

export function withAddedNode(
    edits: GraphEditsState,
    node: InfraNode
): GraphEditsState {
    return { ...edits, addedNodes: [...edits.addedNodes, node] }
}

export function withAddedEdge(
    edits: GraphEditsState,
    edge: InfraEdge
): GraphEditsState {
    return { ...edits, addedEdges: [...edits.addedEdges, edge] }
}
