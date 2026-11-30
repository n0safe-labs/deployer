'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { InfraEventRail } from '@/domains/infra/components/event-rail'
import { InfraFindingsPanel } from '@/domains/infra/components/findings-panel'
import { InfraCanvas, type InfraFocusRequest } from '@/domains/infra/components/infra-canvas'
import { InfraCreateSheet } from '@/domains/infra/components/infra-node-actions'
import { InfraSidePanel } from '@/domains/infra/components/infra-side-panel'
import { InfraToolbar } from '@/domains/infra/components/infra-toolbar'
import { InfraTree } from '@/domains/infra/components/infra-tree'
import { defaultExpansion } from '@/domains/infra/components/view-model'
import { applyGraphEdits, hasEdits } from '@/domains/infra/edits'
import { infraEditStore, useInfraEdits } from '@/domains/infra/edits-store'
import { reveal, allowedNodes, expansionForMatches } from '@/domains/infra/expand'
import { countBySeverity, infraFindings } from '@/domains/infra/findings'
import { buildInfra } from '@/domains/infra/build'
import { demoSnapshot } from '@/domains/infra/demo'
import { useTreeInfraGraph } from '@/domains/tree/use-tree-graph'
import { DEFAULT_FILTERS, ENV_KINDS, ORG_ID, type EnvKind, type InfraFilters } from '@/domains/infra/types'
import { useTree } from '@/domains/tree/store'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewNote } from '@/mocks/preview-note'

import { Button, CountBadge, EmptyState, NotChecked, PageFrame, PageHeader, ReadError, SegmentedControl, Skeleton, Switch } from '@deployer/ui/dashboard'

const VIEWS = ['map', 'list'] as const
const PANELS = ['node', 'findings', 'events'] as const
const SAMPLES = ['auto', 'on', 'off'] as const

/**
 * What the address holds: the things worth sharing or bookmarking. Which containers are open
 * lives in sessionStorage (it can be long). `?focus=<nodeId>` reveals and selects a node on
 * arrival; other screens use it to deep-link into the graph.
 */
const VIEW = {
    view: param.oneOf(VIEWS, 'map'),
    panel: param.oneOf(PANELS, 'findings'),
    q: param.string(),
    sel: param.string(),
    focus: param.string(),
    sample: param.oneOf(SAMPLES, 'auto'),
    previews: param.bool(true),
    platform: param.bool(false),
    external: param.bool(true),
    crossings: param.bool(false),
    hideEnv: param.list(),
}

const storageKey = (source: string) => `infra:expanded:${source}`

/** Which graph the current edits belong to, across page mounts. */
let editsSource: string | null = null

function loadExpanded(source: string): Set<string> | null {
    try {
        const raw = window.sessionStorage.getItem(storageKey(source))
        if (!raw) return null
        const parsed: unknown = JSON.parse(raw)
        if (Array.isArray(parsed)) return new Set(parsed.filter((entry): entry is string => typeof entry === 'string'))
    } catch {
        // Storage can be blocked: start closed.
    }
    return null
}

function saveExpanded(source: string, expanded: ReadonlySet<string>) {
    try {
        window.sessionStorage.setItem(storageKey(source), JSON.stringify([...expanded]))
    } catch {
        // Not persisted; the view still works.
    }
}

export default function InfrastructurePage() {
    const { state, set } = useUrlState(VIEW)
    const setRef = useRef(set)
    setRef.current = set

    const [view, setView] = useState<(typeof VIEWS)[number]>(state.view)
    const [panel, setPanel] = useState<(typeof PANELS)[number]>(state.panel)
    const [sample, setSample] = useState<(typeof SAMPLES)[number]>(state.sample)
    const [selected, setSelected] = useState<string | null>(state.sel === '' ? null : state.sel)
    const [filters, setFilters] = useState<InfraFilters>(() => ({
        ...DEFAULT_FILTERS,
        query: state.q,
        showPreviews: state.previews,
        showPlatform: state.platform,
        showExternal: state.external,
        onlyCrossings: state.crossings,
        envKinds: ENV_KINDS.map((entry) => entry.value).filter((kind) => !state.hideEnv.includes(kind)),
    }))
    const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpansion(undefined))
    const [highlightIds, setHighlightIds] = useState<string[] | null>(null)
    const [focus, setFocus] = useState<InfraFocusRequest | null>(null)
    const [fitNonce, setFitNonce] = useState(0)
    const [adding, setAdding] = useState(false)
    const nonce = useRef(0)

    const tree = useTree()
    const realProjectCount = tree.state.groups.filter((group) => group.projectId !== null).length
    const showingSample = sample === 'on' || (sample === 'auto' && tree.ready && realProjectCount < 2)
    const source = showingSample ? 'sample' : 'real'
    const sampleReason = showingSample ? (sample === 'on' ? 'chosen' : 'sparse') : null
    const snapshot = useMemo(() => (showingSample ? demoSnapshot() : null), [showingSample])
    const sampleGraph = useMemo(() => (snapshot === null ? null : buildInfra(snapshot)), [snapshot])
    const treeGraph = useTreeInfraGraph()
    // The tree is the real graph: groups, services, instances, components. The sample company is
    // not a tree the browser stores, so it keeps its snapshot graph.
    const rawGraph = showingSample ? sampleGraph : treeGraph
    const isPending = !showingSample && !tree.ready && !tree.isError
    const isError = !showingSample && tree.isError
    const refetch = () => void tree.refetch()
    const notChecked: string[] = []
    const edits = useInfraEdits()
    // Front-end graph edits (rename, stop, add, remove) are applied on top of the built graph, so
    // the map, the counts, the findings and the inspector all see the same edited state.
    const graph = useMemo(() => (rawGraph ? applyGraphEdits(rawGraph, edits) : null), [rawGraph, edits])
    const findings = useMemo(() => (graph ? infraFindings(graph) : []), [graph])
    const counts = useMemo(() => countBySeverity(findings), [findings])
    const highlightSet = useMemo(() => (highlightIds ? new Set(highlightIds) : null), [highlightIds])

    // Restore which containers were open for this source; remember changes.
    const restored = useRef<string | null>(null)
    useEffect(() => {
        if (restored.current === source) return
        restored.current = source
        setExpanded(loadExpanded(source) ?? defaultExpansion(undefined))
        // Edits made against one graph have no meaning in the other (sample vs real). A remount
        // with the same source keeps them.
        if (editsSource !== null && editsSource !== source) infraEditStore.reset()
        editsSource = source
    }, [source])
    useEffect(() => {
        if (restored.current === source) saveExpanded(source, expanded)
    }, [source, expanded])

    // Keep the address in step with the view (one patch, after a pause).
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setRef.current({
                view,
                panel,
                sample,
                q: filters.query,
                sel: selected ?? '',
                previews: filters.showPreviews,
                platform: filters.showPlatform,
                external: filters.showExternal,
                crossings: filters.onlyCrossings,
                hideEnv: ENV_KINDS.map((entry) => entry.value).filter((kind) => !filters.envKinds.includes(kind)),
                focus: '',
            })
        }, 300)
        return () => window.clearTimeout(timer)
    }, [view, panel, sample, filters, selected])

    const onSelect = useCallback((id: string | null) => {
        setSelected(id)
        setHighlightIds(null)
        if (id) setPanel('node')
    }, [])

    const focusNode = useCallback(
        (id: string, edgeId?: string) => {
            if (!graph) return
            const node = graph.nodes.find((entry) => entry.id === id)
            if (!node) return
            // A node hidden by a switch has to be let back in before it can be shown.
            let next = filters
            if (node.scope === 'platform' && !next.showPlatform) next = { ...next, showPlatform: true }
            if (node.scope === 'external' && !next.showExternal) next = { ...next, showExternal: true }
            if (node.previewId !== null && !next.showPreviews) next = { ...next, showPreviews: true }
            const kind: EnvKind | null = node.envKind
            if (kind !== null && !next.envKinds.includes(kind)) next = { ...next, envKinds: [...next.envKinds, kind] }
            if (next !== filters) setFilters(next)
            let open = reveal(graph, expanded, id)
            const edge = edgeId ? graph.edges.find((entry) => entry.id === edgeId) : undefined
            if (edge) open = reveal(graph, reveal(graph, open, edge.from), edge.to)
            setExpanded(open)
            setSelected(id)
            setPanel('node')
            setHighlightIds(null)
            nonce.current += 1
            setFocus(edge ? { id, nonce: nonce.current, edgeId: edge.id } : { id, nonce: nonce.current })
        },
        [graph, filters, expanded]
    )

    // `?focus=` on arrival, and when another screen links here again.
    // The address is rewritten (and `focus` dropped) before a slow load finishes, so the value
    // seen on arrival is kept here until the graph exists.
    const pendingFocus = useRef(state.focus)
    const lastFocus = useRef<string>('')
    useEffect(() => {
        if (state.focus !== '') pendingFocus.current = state.focus
        if (state.focus === '' && pendingFocus.current === '') lastFocus.current = ''
        const wanted = pendingFocus.current
        if (!graph || wanted === '' || wanted === lastFocus.current) return
        lastFocus.current = wanted
        pendingFocus.current = ''
        focusNode(wanted)
    }, [graph, state.focus, focusNode])

    // A search narrows the graph to matches and their ancestors; open those containers so the
    // matches are actually on screen. Only when the query itself changes, never when an edit
    // rebuilds the graph.
    const lastQuery = useRef('')
    useEffect(() => {
        const query = filters.query.trim()
        if (query === '') {
            lastQuery.current = ''
            return
        }
        if (!graph || query === lastQuery.current) return
        lastQuery.current = query
        const { matches } = allowedNodes(graph, filters)
        const open = expansionForMatches(graph, matches)
        setExpanded((current) => {
            const next = new Set(current)
            for (const id of open) next.add(id)
            return next
        })
    }, [graph, filters])

    const sampleSwitch = (
        <Switch
            checked={source === 'sample'}
            onCheckedChange={(on) => setSample(on ? 'on' : 'off')}
            label="Show a sample company"
        />
    )

    const header = (
        <PageHeader
            title="Infrastructure"
            description="Everything you run, from organization to replica. Open what you need."
            actions={
                <div className="flex flex-wrap items-center gap-4">
                    {sampleSwitch}
                    <Button onClick={() => { setAdding(true) }}>Add to organization</Button>
                    <SegmentedControl
                        aria-label="View"
                        value={view}
                        onValueChange={(value) => setView(value === 'list' ? 'list' : 'map')}
                        options={[
                            { value: 'map', label: 'Map' },
                            { value: 'list', label: 'List' },
                        ]}
                    />
                </div>
            }
        />
    )

    if (isPending && !graph) {
        return (
            <PageFrame>
                {header}
                <div role="status" aria-busy="true" className="flex flex-col gap-3">
                    <span className="sr-only">Loading the infrastructure</span>
                    <Skeleton className="h-24 w-full" />
                    <Skeleton className="h-[50dvh] w-full" />
                </div>
            </PageFrame>
        )
    }

    if (isError) {
        return (
            <PageFrame>
                {header}
                <div className="border-border bg-card overflow-hidden rounded-lg border">
                    <ReadError what="your projects" onRetry={refetch} />
                </div>
            </PageFrame>
        )
    }

    if (!graph) return null

    if (source === 'real' && realProjectCount === 0) {
        return (
            <PageFrame>
                {header}
                <div className="border-border bg-card rounded-lg border">
                    <EmptyState
                        title="No group yet"
                        hint="The infrastructure map shows your groups, their services and instances. Add a group backed by a project, or look at a sample company first."
                        action={
                            <div className="flex gap-2">
                                <Button asChild variant="primary">
                                    <AppLink href="/groups">Open groups</AppLink>
                                </Button>
                                <Button onClick={() => setSample('on')}>Show a sample company</Button>
                            </div>
                        }
                    />
                </div>
            </PageFrame>
        )
    }

    const orgNode = graph.nodes.find((entry) => entry.id === ORG_ID)
    const panelBody =
        panel === 'node' ? (
            <InfraSidePanel graph={graph} nodeId={selected} findings={findings} onFocus={focusNode} onHighlight={setHighlightIds} highlighting={highlightIds !== null} />
        ) : panel === 'findings' ? (
            <InfraFindingsPanel findings={findings} graph={graph} onFocus={focusNode} />
        ) : (
            <InfraEventRail graph={graph} scopeId={selected} onFocus={focusNode} />
        )

    return (
        <PageFrame>
            {header}

            {source === 'sample' ? (
                <PreviewNote what="The map">
                    {sampleReason === 'sparse'
                        ? `This install has ${String(realProjectCount)} project${realProjectCount === 1 ? '' : 's'}, so the map shows a sample company to make the whole picture visible. Turn off “Show a sample company” to see only yours.`
                        : 'This is a sample company, not your infrastructure. Turn off “Show a sample company” to see yours.'}
                </PreviewNote>
            ) : (
                <PreviewNote what="Bindings, exposure and components">
                    <p>
                        Groups, services and instances come from the tree. Bindings, ports and exposure come from the topology model and are derived until the backend
                        holds them.
                    </p>
                </PreviewNote>
            )}

            {notChecked.length > 0 ? <NotChecked sources={notChecked} onRetry={refetch} /> : null}

            <InfraToolbar
                graph={graph}
                filters={filters}
                onFiltersChange={setFilters}
                expanded={expanded}
                onExpandedChange={setExpanded}
                {...(view === 'map' ? { onFit: () => setFitNonce((value) => value + 1) } : {})}
            />

            {highlightIds ? (
                <p className="text-muted-foreground flex items-center gap-3 text-sm" role="status">
                    Highlighting {String(highlightIds.length)} {highlightIds.length === 1 ? 'thing' : 'things'}; the rest is dimmed.
                    <Button size="sm" variant="quiet" onClick={() => setHighlightIds(null)}>
                        Clear highlight
                    </Button>
                </p>
            ) : null}

            {hasEdits(edits) ? (
                <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-sm" role="status">
                    <PreviewNote what="Graph edits">
                        <p>
                            {String(edits.hidden.length + edits.addedNodes.length + Object.keys(edits.patches).length)} changes are kept in this tab: renames, states, added and removed nodes. The graph write API is not built yet.
                        </p>
                    </PreviewNote>
                    <Button size="sm" variant="quiet" onClick={() => { infraEditStore.reset() }}>
                        Reset graph edits
                    </Button>
                </div>
            ) : null}

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
                {view === 'map' ? (
                    <InfraCanvas
                        key={source}
                        graph={graph}
                        filters={filters}
                        onFiltersChange={setFilters}
                        expanded={expanded}
                        onExpandedChange={setExpanded}
                        selectedId={selected}
                        onSelect={onSelect}
                        focusRequest={focus}
                        fitRequest={fitNonce}
                        highlight={highlightSet}
                        height="70dvh"
                    />
                ) : (
                    <div className="border-border bg-card h-[70dvh] min-h-80 overflow-hidden rounded-lg border">
                        <InfraTree
                            graph={graph}
                            expanded={expanded}
                            onExpandedChange={setExpanded}
                            filters={filters}
                            selectedId={selected}
                            onSelect={onSelect}
                            className="h-full"
                        />
                    </div>
                )}

                <aside aria-label="Details" className="border-border bg-card flex flex-col overflow-hidden rounded-lg border lg:h-[70dvh]">
                    <div className="border-border border-b p-2">
                        <SegmentedControl
                            aria-label="Panel"
                            size="sm"
                            value={panel}
                            onValueChange={(value) => setPanel(value === 'node' || value === 'events' ? value : 'findings')}
                            options={[
                                { value: 'node', label: 'Selection' },
                                {
                                    value: 'findings',
                                    label: (
                                        <span className="flex items-center gap-1.5">
                                            Findings
                                            <CountBadge count={counts.danger + counts.warn + counts.info} />
                                        </span>
                                    ),
                                },
                                { value: 'events', label: 'Events' },
                            ]}
                        />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto">{panelBody}</div>
                </aside>
            </div>

            {adding && orgNode ? (
                <InfraCreateSheet
                    key={`add:${source}`}
                    open
                    onOpenChange={(next) => {
                        setAdding(next)
                    }}
                    parent={orgNode}
                />
            ) : null}
        </PageFrame>
    )
}
