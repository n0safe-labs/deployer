import { ancestorsOf, indexChildren } from './expand'

import type { InfraEdge, InfraEvent, InfraGraph, InfraNode } from '../types'

/**
 * Questions worth asking of the graph.
 *
 * "Depends on" has a direction, and the edge kinds disagree about it, so it is stated once here:
 *
 *   routes   from depends on to      (a domain is broken when its service is)
 *   binds    from depends on to      (a consumer is broken when its provider is)
 *   uses     from depends on to      (a service is broken when its DNS or database is)
 *   tool     from depends on to      (a tool is useless without its target)
 *   deploys  to depends on from      (a service cannot be updated without its git provider)
 *   previews  from depends on to      (a preview is broken when what it is wired to is)
 *   shares                           no dependency
 */

export function dependencyOf(
    edge: InfraEdge
): { dependent: string; dependency: string } | null {
    switch (edge.kind) {
        case 'routes':
        case 'binds':
        case 'uses':
        case 'tool':
        case 'previews':
            return { dependent: edge.from, dependency: edge.to }
        case 'deploys':
            return { dependent: edge.to, dependency: edge.from }
        default:
            return null
    }
}

interface Adjacency {
    dependentsOf: Map<string, string[]>
    dependenciesOf: Map<string, string[]>
}

export function adjacency(graph: InfraGraph): Adjacency {
    const dependentsOf = new Map<string, string[]>()
    const dependenciesOf = new Map<string, string[]>()
    for (const edge of graph.edges) {
        const link = dependencyOf(edge)
        if (!link) continue
        dependentsOf.set(link.dependency, [
            ...(dependentsOf.get(link.dependency) ?? []),
            link.dependent,
        ])
        dependenciesOf.set(link.dependent, [
            ...(dependenciesOf.get(link.dependent) ?? []),
            link.dependency,
        ])
    }
    // A component cannot run without the instance it belongs to: when the instance is down, so is
    // everything routed to one of its components. Containment is not an edge, so this is stated here.
    for (const node of graph.nodes) {
        if (node.kind !== 'component' || node.parentId === null) continue
        dependentsOf.set(node.parentId, [
            ...(dependentsOf.get(node.parentId) ?? []),
            node.id,
        ])
        dependenciesOf.set(node.id, [
            ...(dependenciesOf.get(node.id) ?? []),
            node.parentId,
        ])
    }
    return { dependentsOf, dependenciesOf }
}

export interface Reach {
    /** Node id to its distance (1 = direct). The starting node is not included. */
    distances: Map<string, number>
    ordered: InfraNode[]
}

function traverse(
    graph: InfraGraph,
    start: string,
    next: Map<string, string[]>
): Reach {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const distances = new Map<string, number>()
    const queue: string[] = [start]
    distances.set(start, 0)
    while (queue.length > 0) {
        const current = queue.shift()
        if (current === undefined) break
        const distance = distances.get(current) ?? 0
        for (const neighbour of next.get(current) ?? []) {
            if (distances.has(neighbour)) continue
            distances.set(neighbour, distance + 1)
            queue.push(neighbour)
        }
    }
    distances.delete(start)
    const ordered = [...distances.entries()]
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
        .map(([id]) => byId.get(id))
        .filter((node): node is InfraNode => node !== undefined)
    return { distances, ordered }
}

/** What stops working, directly or through other things, if this node does. */
export function blastRadius(graph: InfraGraph, id: string): Reach {
    return traverse(graph, id, adjacency(graph).dependentsOf)
}

/** What this node needs in order to work, however far down. */
export function dependencies(graph: InfraGraph, id: string): Reach {
    return traverse(graph, id, adjacency(graph).dependenciesOf)
}

/** The nodes below a container, at any depth. */
export function descendants(graph: InfraGraph, id: string): InfraNode[] {
    const children = indexChildren(graph.nodes)
    const out: InfraNode[] = []
    const walk = (parent: string) => {
        for (const child of children.get(parent) ?? []) {
            out.push(child)
            walk(child.id)
        }
    }
    walk(id)
    return out
}

/** Blast radius of a whole container: everything that depends on anything inside it, from outside it. */
export function blastRadiusOfContainer(
    graph: InfraGraph,
    id: string
): InfraNode[] {
    const inside = new Set([
        id,
        ...descendants(graph, id).map((node) => node.id),
    ])
    const affected = new Map<string, InfraNode>()
    for (const member of inside) {
        for (const node of blastRadius(graph, member).ordered)
            if (!inside.has(node.id)) affected.set(node.id, node)
    }
    return [...affected.values()]
}

/** Shortest chain of connections between two nodes, ignoring direction. */
export function shortestPath(
    graph: InfraGraph,
    from: string,
    to: string
): { nodes: string[]; edges: InfraEdge[] } | null {
    if (from === to) return { nodes: [from], edges: [] }
    const neighbours = new Map<string, { id: string; edge: InfraEdge }[]>()
    for (const edge of graph.edges) {
        neighbours.set(edge.from, [
            ...(neighbours.get(edge.from) ?? []),
            { id: edge.to, edge },
        ])
        neighbours.set(edge.to, [
            ...(neighbours.get(edge.to) ?? []),
            { id: edge.from, edge },
        ])
    }
    const previous = new Map<string, { id: string; edge: InfraEdge }>()
    const queue = [from]
    const seen = new Set([from])
    while (queue.length > 0) {
        const current = queue.shift()
        if (current === undefined) break
        for (const next of neighbours.get(current) ?? []) {
            if (seen.has(next.id)) continue
            seen.add(next.id)
            previous.set(next.id, { id: current, edge: next.edge })
            if (next.id === to) {
                const nodes = [to]
                const edges: InfraEdge[] = []
                let cursor = to
                while (cursor !== from) {
                    const step = previous.get(cursor)
                    if (!step) break
                    edges.unshift(step.edge)
                    nodes.unshift(step.id)
                    cursor = step.id
                }
                return { nodes, edges }
            }
            queue.push(next.id)
        }
    }
    return null
}

/** The edges that cross an environment, project or platform boundary: where mistakes live. */
export function crossings(graph: InfraGraph): InfraEdge[] {
    return graph.edges.filter(
        (edge) => edge.crossEnv || edge.crossProject || edge.external
    )
}

/** Events on a node or anything below it, newest first. */
export function eventsUnder(
    graph: InfraGraph,
    id: string,
    limit = 50
): InfraEvent[] {
    const inside = new Set([
        id,
        ...descendants(graph, id).map((node) => node.id),
    ])
    return graph.events
        .filter((event) => inside.has(event.nodeId))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit)
}

/** Breadcrumb from the organization down to a node. */
export function breadcrumb(graph: InfraGraph, id: string): InfraNode[] {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const self = byId.get(id)
    if (!self) return []
    return [...ancestorsOf(byId, id).reverse(), self]
}
