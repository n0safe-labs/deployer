import { EDGE_WORD, ENV_WORD } from '@/domains/infra/components/view-model'
import {
    ancestorsOf,
    indexChildren,
    visibleGraph,
} from '@/domains/infra/core/expand'
import {
    blastRadius,
    dependencies,
    dependencyOf,
    descendants,
} from '@/domains/infra/core/query'
import {
    ALL_KINDS,
    ENV_KINDS,
    type EdgeKind,
    type EnvKind,
    type Expansion,
    type InfraEdge,
    type InfraFilters,
    type InfraGraph,
    type InfraKind,
    type InfraNode,
} from '@/domains/infra/types'

/**
 * The pure side of a group's Graph tab: what the controls mean for the canvas, which environments
 * and previews a group really has, and the connections of a node (or of the whole group) written
 * as sentences. No React here, so the rules can be checked by hand in the spec.
 */

// ── the view the controls describe ───────────────────────────────────────────

/** Environments are a lens: `all`, or one kind. The services stay; only their instances change. */
export type EnvLens = 'all' | EnvKind
export type GraphMode = 'long-lived' | 'previews' | 'both'
export type GraphDetail = 'services' | 'instances' | 'components'

export interface GraphView {
    lens: EnvLens
    mode: GraphMode
    detail: GraphDetail
    onlyCrossings: boolean
    query: string
}

/** The calm start: every environment, long-lived and previews, services only. */
export const DEFAULT_GRAPH_VIEW: GraphView = {
    lens: 'all',
    mode: 'both',
    detail: 'services',
    onlyCrossings: false,
    query: '',
}

const ENV_VALUES: readonly EnvKind[] = ENV_KINDS.map((entry) => entry.value)
const MODES: readonly GraphMode[] = ['long-lived', 'previews', 'both']
const DETAILS: readonly GraphDetail[] = ['services', 'instances', 'components']

/** Kinds that only hold other things. */
const GROUPING: readonly InfraKind[] = ['organization', 'group']

export const graphStorageKey = (path: string): string =>
    `deployer.group-graph.${path}`

/** What is kept for a group in sessionStorage. The search text is not kept. */
export function serialiseView(view: GraphView): string {
    return JSON.stringify({
        lens: view.lens,
        mode: view.mode,
        detail: view.detail,
        onlyCrossings: view.onlyCrossings,
    })
}

/** The view kept earlier, or null when there is none or it is not one we wrote. */
export function parseStoredView(raw: string | null): GraphView | null {
    if (raw === null) return null
    try {
        const value: unknown = JSON.parse(raw)
        if (typeof value !== 'object' || value === null) return null
        const record = value as Record<string, unknown>
        const lens = record.lens
        const mode = record.mode
        const detail = record.detail
        const crossings = record.onlyCrossings
        const okLens =
            lens === 'all' ||
            (typeof lens === 'string' &&
                (ENV_VALUES as readonly string[]).includes(lens))
        const okMode =
            typeof mode === 'string' &&
            (MODES as readonly string[]).includes(mode)
        const okDetail =
            typeof detail === 'string' &&
            (DETAILS as readonly string[]).includes(detail)
        if (!okLens || !okMode || !okDetail || typeof crossings !== 'boolean')
            return null
        return {
            lens: lens as EnvLens,
            mode: mode as GraphMode,
            detail: detail as GraphDetail,
            onlyCrossings: crossings,
            query: '',
        }
    } catch {
        return null
    }
}

// ── what the group holds ─────────────────────────────────────────────────────

/** The group's own node and everything below it. */
export function insideIds(graph: InfraGraph, rootId: string): Set<string> {
    return new Set([
        rootId,
        ...descendants(graph, rootId).map((node) => node.id),
    ])
}

/** Everything below the group, not the group itself. */
export function nodesInside(graph: InfraGraph, rootId: string): InfraNode[] {
    const inside = insideIds(graph, rootId)
    return graph.nodes.filter(
        (node) => inside.has(node.id) && node.id !== rootId
    )
}

/** The environment kinds that exist among the group's instances, in the usual order. */
export function envKindsPresent(graph: InfraGraph, rootId: string): EnvKind[] {
    const found = new Set<EnvKind>()
    for (const node of nodesInside(graph, rootId))
        if (node.kind === 'instance' && node.envKind !== null)
            found.add(node.envKind)
    return ENV_VALUES.filter((kind) => found.has(kind))
}

/** Preview deployments (and what hangs off them) inside the group. */
export function previewNodeIds(graph: InfraGraph, rootId: string): string[] {
    return nodesInside(graph, rootId)
        .filter((node) => node.previewId !== null)
        .map((node) => node.id)
}

/** The services of the group and its subgroups: the direct children of a group that are not groups. */
export function serviceNodes(graph: InfraGraph, rootId: string): InfraNode[] {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    return nodesInside(graph, rootId).filter((node) => {
        if (GROUPING.includes(node.kind) || node.kind === 'network')
            return false
        const parent =
            node.parentId === null ? undefined : byId.get(node.parentId)
        return parent !== undefined && GROUPING.includes(parent.kind)
    })
}

// ── from the controls to the canvas ──────────────────────────────────────────

/** The canvas filters for a view. Services only also drops the boundary markers to stay calm. */
export function filtersFor(view: GraphView): InfraFilters {
    return {
        envKinds: view.lens === 'all' ? [...ENV_VALUES] : [view.lens],
        kinds:
            view.detail === 'services'
                ? ALL_KINDS.filter((kind) => kind !== 'network')
                : [...ALL_KINDS],
        showPreviews: view.mode !== 'long-lived',
        showPlatform: false,
        showExternal: true,
        onlyCrossings: view.onlyCrossings,
        query: view.query,
    }
}

/**
 * What is open for a level of detail. Groups are always open so the services show. Services only
 * stops there; with instances opens each service that has instances; with components opens
 * everything that has something inside.
 */
export function baseExpansion(
    graph: InfraGraph,
    rootId: string,
    detail: GraphDetail
): Set<string> {
    const open = new Set<string>([rootId])
    const inside = nodesInside(graph, rootId)
    const services = new Set(serviceNodes(graph, rootId).map((node) => node.id))
    const parentsWithChildren = new Set<string>()
    const parentsWithInstances = new Set<string>()
    for (const node of graph.nodes) {
        if (node.parentId === null) continue
        parentsWithChildren.add(node.parentId)
        if (node.kind === 'instance') parentsWithInstances.add(node.parentId)
    }
    for (const node of inside) {
        if (GROUPING.includes(node.kind)) {
            open.add(node.id)
            continue
        }
        if (
            detail === 'instances' &&
            services.has(node.id) &&
            parentsWithInstances.has(node.id)
        )
            open.add(node.id)
        if (detail === 'components' && parentsWithChildren.has(node.id))
            open.add(node.id)
    }
    return open
}

/** One more level opened everywhere something drawn is still closed. */
export function expandOneLevel(
    scoped: InfraGraph,
    expanded: Expansion,
    filters: InfraFilters
): Set<string> {
    const view = visibleGraph(scoped, expanded, filters)
    const next = new Set(expanded)
    for (const entry of view.byId.values())
        if (entry.childCount > 0 && !entry.expanded) next.add(entry.node.id)
    return next
}

/** In Previews mode, the previews stand out and the rest dims. Null when nothing needs lighting. */
export function previewHighlight(
    graph: InfraGraph,
    rootId: string,
    mode: GraphMode
): ReadonlySet<string> | null {
    if (mode !== 'previews') return null
    const ids = previewNodeIds(graph, rootId)
    return ids.length === 0 ? null : new Set(ids)
}

// ── what is linked ───────────────────────────────────────────────────────────

export type CrossingFlag = 'crossEnv' | 'crossProject' | 'external'

export const CROSSING_WORD: Record<CrossingFlag, string> = {
    crossEnv: 'Crosses environments',
    crossProject: 'Crosses groups',
    external: 'Leaves the platform',
}

export interface LinkEnd {
    id: string
    /** `shop`, `shop@staging`, `shop/web@production`. */
    name: string
    /** Environment kinds this end runs in (an instance: its own). */
    envs: EnvKind[]
    /** The end is itself an instance or a part of one, so its name already says where. */
    inEnv: boolean
}

export interface LinkRow {
    id: string
    edgeId: string
    from: LinkEnd
    to: LinkEnd
    kind: EdgeKind
    kindWord: string
    flags: CrossingFlag[]
    /** "shop calls db (binds, group exposure)". */
    sentence: string
    /** The binding name or alias, as written on the edge. */
    detail: string
    /** "shop: Production, Staging · db: Production", for ends whose name does not say where. */
    envNote: string
    /** The node a click brings into view: the other end of the selection, or the source for a group. */
    focusId: string
    focusName: string
    href: string | null
}

export interface ReachRow {
    id: string
    name: string
    envs: EnvKind[]
    /** 1 is direct. */
    distance: number
    href: string | null
}

export interface LinksModel {
    subjectId: string
    subjectName: string
    /** No node is selected: the model describes the whole group. */
    wholeGroup: boolean
    connections: LinkRow[]
    crossings: LinkRow[]
    fromOutside: LinkRow[]
    usedBy: ReachRow[]
    dependsOn: ReachRow[]
}

export interface LinksOptions {
    /** Environment kinds currently shown; others are left out of the environment notes. */
    envKinds: readonly EnvKind[]
    /** Connections list only the ones that cross a boundary. */
    onlyCrossings: boolean
}

function lowerFirst(text: string): string {
    return text === ''
        ? text
        : `${text.charAt(0).toLowerCase()}${text.slice(1)}`
}

function verbOf(kind: EdgeKind, crossing: boolean): string {
    switch (kind) {
        case 'routes':
            return 'sends requests to'
        case 'binds':
            return crossing ? 'reaches' : 'calls'
        case 'uses':
            return crossing ? 'reaches' : 'uses'
        case 'deploys':
            return 'delivers code to'
        case 'previews':
            return 'is wired to'
        case 'tool':
            return 'is attached to'
        case 'shares':
            return 'is shared with'
    }
}

function flagsOf(edge: InfraEdge): CrossingFlag[] {
    const flags: CrossingFlag[] = []
    if (edge.crossEnv) flags.push('crossEnv')
    if (edge.crossProject) flags.push('crossProject')
    if (edge.external) flags.push('external')
    return flags
}

/** `DATABASE_URL · group` is a name and an exposure; anything else is just a name. */
function splitLabel(label: string): { name: string; exposure: string } {
    const at = label.indexOf(' · ')
    if (at < 0) return { name: label, exposure: '' }
    return { name: label.slice(0, at), exposure: label.slice(at + 3) }
}

function nameOf(node: InfraNode, byId: ReadonlyMap<string, InfraNode>): string {
    const parent = node.parentId === null ? undefined : byId.get(node.parentId)
    if (parent === undefined || GROUPING.includes(parent.kind))
        return node.label
    if (node.kind === 'instance') return `${parent.label}@${node.label}`
    if (parent.kind === 'instance') {
        const service =
            parent.parentId === null ? undefined : byId.get(parent.parentId)
        return `${service === undefined ? '' : `${service.label}/`}${node.label}@${parent.label}`
    }
    return `${parent.label}/${node.label}`
}

function envsOf(
    node: InfraNode,
    children: ReadonlyMap<string | null, InfraNode[]>,
    shown: ReadonlySet<EnvKind>
): EnvKind[] {
    const found = new Set<EnvKind>()
    if (node.envKind !== null) found.add(node.envKind)
    else
        for (const child of children.get(node.id) ?? [])
            if (child.kind === 'instance' && child.envKind !== null)
                found.add(child.envKind)
    return ENV_VALUES.filter((kind) => found.has(kind) && shown.has(kind))
}

const byName = (a: { name: string }, b: { name: string }): number =>
    a.name.localeCompare(b.name)

/**
 * The connections of a selected node, or of the whole group when none is selected, as rows a
 * person can read:
 *   - connections: the edges themselves, as sentences
 *   - crossings: the ones that cross an environment, a group or the platform
 *   - fromOutside: edges where something outside the group depends on something here
 *   - usedBy: everything that stops working if this goes down (blast radius)
 *   - dependsOn: everything this needs to work, from anywhere
 */
export function buildLinks(
    graph: InfraGraph,
    rootId: string,
    selectedId: string | null,
    options: LinksOptions
): LinksModel {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const children = indexChildren(graph.nodes)
    const inside = insideIds(graph, rootId)
    const shown = new Set(options.envKinds)
    const selected =
        selectedId !== null && selectedId !== rootId
            ? byId.get(selectedId)
            : undefined
    const scope =
        selected === undefined
            ? inside
            : new Set([
                  selected.id,
                  ...descendants(graph, selected.id).map((node) => node.id),
              ])

    const endOf = (id: string): LinkEnd => {
        const node = byId.get(id)
        if (node === undefined) return { id, name: id, envs: [], inEnv: false }
        return {
            id,
            name: nameOf(node, byId),
            envs: envsOf(node, children, shown),
            inEnv: node.envKind !== null,
        }
    }

    const rowOf = (edge: InfraEdge): LinkRow => {
        const from = endOf(edge.from)
        const to = endOf(edge.to)
        const flags = flagsOf(edge)
        const { name, exposure } = splitLabel(edge.label)
        const kindWord = EDGE_WORD[edge.kind]
        const inner =
            flags.length > 0
                ? flags.map((flag) => lowerFirst(CROSSING_WORD[flag]))
                : [
                      lowerFirst(kindWord),
                      exposure !== '' ? `${exposure} exposure` : name,
                  ].filter((part) => part !== '')
        const sentence = `${from.name} ${verbOf(edge.kind, flags.length > 0)} ${to.name}${inner.length > 0 ? ` (${inner.join(', ')})` : ''}`
        const focus =
            selected === undefined ? from : scope.has(edge.from) ? to : from
        const envNote = [from, to]
            .filter((end) => !end.inEnv && end.envs.length > 0)
            .map(
                (end) =>
                    `${end.name}: ${end.envs.map((kind) => ENV_WORD[kind]).join(', ')}`
            )
            .join(' · ')
        return {
            id: edge.id,
            edgeId: edge.id,
            from,
            to,
            kind: edge.kind,
            kindWord,
            flags,
            sentence,
            detail: exposure !== '' ? name : edge.label,
            envNote,
            focusId: focus.id,
            focusName: focus.name,
            href: byId.get(focus.id)?.href ?? null,
        }
    }
    const order = (a: LinkRow, b: LinkRow): number =>
        a.from.name.localeCompare(b.from.name) ||
        a.to.name.localeCompare(b.to.name) ||
        a.kind.localeCompare(b.kind)

    const touching = graph.edges.filter(
        (edge) => scope.has(edge.from) || scope.has(edge.to)
    )
    const wholeGroup = selected === undefined
    const listed = wholeGroup
        ? touching.filter(
              (edge) => inside.has(edge.from) && inside.has(edge.to)
          )
        : touching
    const connections = listed
        .filter((edge) => !options.onlyCrossings || flagsOf(edge).length > 0)
        .map(rowOf)
        .sort(order)
    const crossings = touching
        .filter((edge) => flagsOf(edge).length > 0)
        .map(rowOf)
        .sort(order)
    const fromOutside = touching
        .filter((edge) => {
            const link = dependencyOf(edge)
            return (
                link !== null &&
                scope.has(link.dependency) &&
                !inside.has(link.dependent)
            )
        })
        .map(rowOf)
        .sort(order)

    // Reach: the group's services (or the selection and what is inside it) are the starting points.
    const members =
        selected === undefined
            ? serviceNodes(graph, rootId).map((node) => node.id)
            : [...scope]
    const exclude = new Set<string>(scope)
    if (selected !== undefined)
        for (const ancestor of ancestorsOf(byId, selected.id))
            exclude.add(ancestor.id)
    const reach = (direction: 'dependents' | 'dependencies'): ReachRow[] => {
        const best = new Map<string, number>()
        for (const id of members) {
            const found =
                direction === 'dependents'
                    ? blastRadius(graph, id)
                    : dependencies(graph, id)
            for (const [other, distance] of found.distances) {
                if (exclude.has(other)) continue
                const known = best.get(other)
                if (known === undefined || distance < known)
                    best.set(other, distance)
            }
        }
        const rows: ReachRow[] = []
        for (const [id, distance] of best) {
            const node = byId.get(id)
            if (
                node === undefined ||
                node.kind === 'router' ||
                node.kind === 'lb' ||
                node.kind === 'network'
            )
                continue
            rows.push({
                id,
                name: nameOf(node, byId),
                envs: envsOf(node, children, shown),
                distance,
                href: node.href,
            })
        }
        return rows.sort((a, b) => a.distance - b.distance || byName(a, b))
    }

    return {
        subjectId: selected === undefined ? rootId : selected.id,
        subjectName:
            selected === undefined
                ? (byId.get(rootId)?.label ?? 'This group')
                : nameOf(selected, byId),
        wholeGroup,
        connections,
        crossings,
        fromOutside,
        usedBy: reach('dependents'),
        dependsOn: reach('dependencies'),
    }
}
