import { descendants } from '../core/query'
import { ENV_KINDS, ORG_ID } from '../types'

import type { LayoutOptions } from '../core/layout'
import type {
    EdgeKind,
    EnvKind,
    Expansion,
    InfraEdge,
    InfraGraph,
    InfraKind,
    InfraNode,
    InfraStatus,
} from '../types'

/**
 * The pure parts of the Infrastructure screen: scoping a graph to one subtree, the words and the
 * line styles. Kept out of the components so the map, the list and the side panel agree.
 */

/** Sized for three lines of text on a card (label, summary, status). */
export const CANVAS_LAYOUT: LayoutOptions = {
    cardWidth: 212,
    cardHeight: 80,
    gap: 14,
    padding: 16,
    headerHeight: 38,
}

export const CONTAINER_KINDS: readonly InfraKind[] = [
    'organization',
    'project',
    'environment',
]

export function isContainerKind(kind: InfraKind): boolean {
    return CONTAINER_KINDS.includes(kind)
}

/**
 * Only the subtree under `rootId`, plus the nodes at the other end of the edges that touch it
 * (as closed cards at the top level), so a project's map still shows what it talks to. The root
 * has no parent in the scoped graph, which makes it the one thing drawn.
 */
export function scopeGraph(
    graph: InfraGraph,
    rootId: string | undefined
): InfraGraph {
    if (rootId === undefined) return graph
    const root = graph.nodes.find((node) => node.id === rootId)
    if (!root) return graph
    const inside = new Set<string>([
        rootId,
        ...descendants(graph, rootId).map((node) => node.id),
    ])
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const edges: InfraEdge[] = graph.edges.filter(
        (edge) => inside.has(edge.from) || inside.has(edge.to)
    )
    const neighbours = new Set<string>()
    for (const edge of edges) {
        for (const end of [edge.from, edge.to])
            if (!inside.has(end)) neighbours.add(end)
    }
    const nodes: InfraNode[] = []
    for (const node of graph.nodes) {
        if (node.id === rootId) nodes.push({ ...root, parentId: null })
        else if (inside.has(node.id)) nodes.push(node)
        else if (neighbours.has(node.id)) {
            const original = byId.get(node.id)
            if (original) nodes.push({ ...original, parentId: null })
        }
    }
    const present = new Set(nodes.map((node) => node.id))
    return {
        nodes,
        edges,
        events: graph.events.filter((event) => present.has(event.nodeId)),
    }
}

/** What is open when nothing was asked for: the organization (so its projects show), or the root. */
export function defaultExpansion(rootId: string | undefined): Set<string> {
    return new Set([rootId ?? ORG_ID])
}

export const ENV_WORD: Record<EnvKind, string> = Object.fromEntries(
    ENV_KINDS.map((entry) => [entry.value, entry.label])
) as Record<EnvKind, string>

export const KIND_WORD: Record<InfraKind, string> = {
    organization: 'Organization',
    group: 'Group',
    project: 'Project',
    environment: 'Environment',
    instance: 'Instance',
    domain: 'Domain',
    service: 'Service',
    database: 'Database',
    worker: 'Worker',
    job: 'Job',
    tool: 'Tool',
    router: 'Router',
    lb: 'Load balancer',
    network: 'Network',
    provider: 'Provider',
    external: 'External API',
    platform: 'Platform service',
    preview: 'Preview',
    component: 'Component',
}

const NOUN: Record<InfraKind, readonly [string, string]> = {
    organization: ['organization', 'organizations'],
    group: ['group', 'groups'],
    project: ['project', 'projects'],
    environment: ['environment', 'environments'],
    instance: ['instance', 'instances'],
    domain: ['domain', 'domains'],
    service: ['service', 'services'],
    database: ['database', 'databases'],
    worker: ['worker', 'workers'],
    job: ['job', 'jobs'],
    tool: ['tool', 'tools'],
    router: ['router', 'routers'],
    lb: ['load balancer', 'load balancers'],
    network: ['network', 'networks'],
    provider: ['provider', 'providers'],
    external: ['external API', 'external APIs'],
    platform: ['platform service', 'platform services'],
    preview: ['preview', 'previews'],
    component: ['component', 'components'],
}

const SUMMARY_ORDER: readonly InfraKind[] = [
    'group',
    'project',
    'environment',
    'instance',
    'service',
    'database',
    'worker',
    'job',
    'domain',
    'tool',
    'provider',
    'external',
    'platform',
    'network',
    'router',
    'lb',
    'preview',
    'component',
]

export function nounOf(kind: InfraKind, count: number): string {
    const [one, many] = NOUN[kind]
    return `${String(count)} ${count === 1 ? one : many}`
}

/** "3 services, 1 database": what is inside, whether or not it is drawn. */
export function summarise(
    below: Partial<Record<InfraKind, number>>,
    max = 3
): string {
    const parts: string[] = []
    for (const kind of SUMMARY_ORDER) {
        const count = below[kind]
        if (count !== undefined && count > 0) parts.push(nounOf(kind, count))
    }
    if (parts.length <= max) return parts.join(', ')
    return `${parts.slice(0, max).join(', ')} and more`
}

export function totalBelow(below: Partial<Record<InfraKind, number>>): number {
    return Object.values(below).reduce<number>(
        (sum, count: number | undefined) => sum + (count ?? 0),
        0
    )
}

export const STATUS_WORD: Record<
    InfraStatus,
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    live: { tone: 'live', word: 'Live' },
    motion: { tone: 'motion', word: 'Changing' },
    fault: { tone: 'fault', word: 'Failing' },
    idle: { tone: 'idle', word: 'Stopped' },
    unknown: { tone: 'idle', word: 'Not checked' },
}

export const EDGE_WORD: Record<EdgeKind, string> = {
    routes: 'Routes',
    binds: 'Binds',
    uses: 'Uses',
    deploys: 'Deploys',
    previews: 'Previews',
    tool: 'Tool',
    shares: 'Shares',
}

/** Group titles for a node's links, said from the node's own point of view. */
export const EDGE_GROUP: Record<EdgeKind, { out: string; in: string }> = {
    routes: { out: 'Sends requests to', in: 'Receives requests from' },
    binds: { out: 'Depends on', in: 'Used by' },
    uses: { out: 'Uses', in: 'Used by' },
    deploys: { out: 'Delivers code to', in: 'Code delivered by' },
    previews: { out: 'Is wired to', in: 'Used by previews' },
    tool: { out: 'Attached to', in: 'Tools attached' },
    shares: { out: 'Shares with', in: 'Shared by' },
}

/** SVG dash patterns by edge kind: the kind is readable without colour. */
export const EDGE_DASH: Record<EdgeKind, string | undefined> = {
    routes: undefined,
    binds: '7 5',
    uses: '2 4',
    deploys: undefined,
    previews: '14 6',
    tool: '9 3 2 3',
    shares: '1 5',
}

export const EDGE_WIDTH: Record<EdgeKind, number> = {
    routes: 1.75,
    binds: 1.5,
    uses: 1.5,
    deploys: 1,
    previews: 1.5,
    tool: 1.5,
    shares: 1.25,
}

export function crossingWord(edge: {
    crossEnv: boolean
    crossProject: boolean
    external: boolean
}): string | null {
    if (edge.crossProject) return 'Crosses projects'
    if (edge.crossEnv) return 'Crosses environments'
    if (edge.external) return 'Leaves the platform'
    return null
}

export function isCrossingEdge(edge: {
    crossEnv: boolean
    crossProject: boolean
    external: boolean
}): boolean {
    return edge.crossEnv || edge.crossProject || edge.external
}

export function isExpansionEqual(a: Expansion, b: Expansion): boolean {
    if (a.size !== b.size) return false
    for (const id of a) if (!b.has(id)) return false
    return true
}
