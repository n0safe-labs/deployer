'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
    Button,
    CountBadge,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SegmentedControl,
    Skeleton,
} from '@deployer/ui/dashboard'

import { InfraEventRail } from '@/domains/infra/components/event-rail'
import { InfraFindingsPanel } from '@/domains/infra/components/findings-panel'
import {
    InfraCanvas,
    type InfraFocusRequest,
} from '@/domains/infra/components/infra-canvas'
import { InfraSidePanel } from '@/domains/infra/components/infra-side-panel'
import { InfraToolbar } from '@/domains/infra/components/infra-toolbar'
import { InfraTree } from '@/domains/infra/components/infra-tree'
import { defaultExpansion } from '@/domains/infra/components/view-model'
import {
    reveal,
    allowedNodes,
    expansionForMatches,
} from '@/domains/infra/core/expand'
import { countBySeverity, infraFindings } from '@/domains/infra/core/findings'
import {
    DEFAULT_FILTERS,
    ENV_KINDS,
    type EnvKind,
    type InfraFilters,
} from '@/domains/infra/types'
import { CreateServiceSheet } from '@/domains/topology/components/create-service/create-service-sheet'
import { NewGroupSheet } from '@/domains/tree/components/groups-projects/new-group-sheet'
import { groupHref } from '@/domains/tree/components/path-crumbs'
import { useTree } from '@/domains/tree/core/store'
import { useTreeInfraGraph } from '@/domains/tree/hooks/use-tree-graph'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Groups } from '@/routes'

const VIEWS = ['map', 'list'] as const
const PANELS = ['node', 'findings', 'events'] as const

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
    previews: param.bool(true),
    platform: param.bool(false),
    external: param.bool(true),
    crossings: param.bool(false),
    hideEnv: param.list(),
}

const storageKey = 'infra:expanded'

function loadExpanded(): Set<string> | null {
    try {
        const raw = window.sessionStorage.getItem(storageKey)
        if (!raw) return null
        const parsed: unknown = JSON.parse(raw)
        if (Array.isArray(parsed))
            return new Set(
                parsed.filter(
                    (entry): entry is string => typeof entry === 'string'
                )
            )
    } catch {
        // Storage can be blocked: start closed.
    }
    return null
}

function saveExpanded(expanded: ReadonlySet<string>) {
    try {
        window.sessionStorage.setItem(storageKey, JSON.stringify([...expanded]))
    } catch {
        // Not persisted; the view still works.
    }
}

export default function InfrastructurePage() {
    const router = useRouter()
    const { state, set } = useUrlState(VIEW)
    const setRef = useRef(set)
    useEffect(() => {
        setRef.current = set
    }, [set])

    const [view, setView] = useState<(typeof VIEWS)[number]>(state.view)
    const [panel, setPanel] = useState<(typeof PANELS)[number]>(state.panel)
    const [selected, setSelected] = useState<string | null>(
        state.sel === '' ? null : state.sel
    )
    const [filters, setFilters] = useState<InfraFilters>(() => ({
        ...DEFAULT_FILTERS,
        query: state.q,
        showPreviews: state.previews,
        showPlatform: state.platform,
        showExternal: state.external,
        onlyCrossings: state.crossings,
        envKinds: ENV_KINDS.map((entry) => entry.value).filter(
            (kind) => !state.hideEnv.includes(kind)
        ),
    }))
    const [expanded, setExpanded] = useState<Set<string>>(() =>
        defaultExpansion(undefined)
    )
    const [highlightIds, setHighlightIds] = useState<string[] | null>(null)
    const [focus, setFocus] = useState<InfraFocusRequest | null>(null)
    const [fitNonce, setFitNonce] = useState(0)
    const [addServiceGroup, setAddServiceGroup] = useState<string | null>(null)
    const [newGroupParent, setNewGroupParent] = useState<string | null>(null)
    const nonce = useRef(0)

    const tree = useTree()
    const realProjectCount = tree.state.groups.filter(
        (group) => group.projectId !== null
    ).length
    const graph = useTreeInfraGraph()
    const rootId = graph?.nodes.find((node) => node.parentId === null)?.id
    const isPending = !tree.ready && !tree.isError
    const isError = tree.isError
    const refetch = () => void tree.refetch()
    const notChecked: string[] = []
    const findings = useMemo(() => (graph ? infraFindings(graph) : []), [graph])
    const counts = useMemo(() => countBySeverity(findings), [findings])
    const highlightSet = useMemo(
        () => (highlightIds ? new Set(highlightIds) : null),
        [highlightIds]
    )

    // Restore which containers were open once the graph names its root; remember later changes.
    const firstSave = useRef(true)
    const restored = useRef(false)
    useEffect(() => {
        if (restored.current || !graph) return
        restored.current = true
        setExpanded(loadExpanded() ?? defaultExpansion(rootId))
    }, [graph, rootId])
    useEffect(() => {
        if (firstSave.current) {
            firstSave.current = false
            return
        }
        saveExpanded(expanded)
    }, [expanded])

    // Keep the address in step with the view (one patch, after a pause).
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setRef.current({
                view,
                panel,
                q: filters.query,
                sel: selected ?? '',
                previews: filters.showPreviews,
                platform: filters.showPlatform,
                external: filters.showExternal,
                crossings: filters.onlyCrossings,
                hideEnv: ENV_KINDS.map((entry) => entry.value).filter(
                    (kind) => !filters.envKinds.includes(kind)
                ),
                focus: '',
            })
        }, 300)
        return () => {
            window.clearTimeout(timer)
        }
    }, [view, panel, filters, selected])

    const onSelect = useCallback((id: string | null) => {
        setSelected(id)
        setHighlightIds(null)
        if (id) setPanel('node')
    }, [])

    const openAddService = useCallback((groupId: string) => {
        setAddServiceGroup(groupId)
    }, [])

    const openAddGroup = useCallback((groupId: string) => {
        setNewGroupParent(groupId)
    }, [])

    const focusNode = useCallback(
        (id: string, edgeId?: string) => {
            if (!graph) return
            const node = graph.nodes.find((entry) => entry.id === id)
            if (!node) return
            // A node hidden by a switch has to be let back in before it can be shown.
            let next = filters
            if (node.scope === 'platform' && !next.showPlatform)
                next = { ...next, showPlatform: true }
            if (node.scope === 'external' && !next.showExternal)
                next = { ...next, showExternal: true }
            if (node.previewId !== null && !next.showPreviews)
                next = { ...next, showPreviews: true }
            const kind: EnvKind | null = node.envKind
            if (kind !== null && !next.envKinds.includes(kind))
                next = { ...next, envKinds: [...next.envKinds, kind] }
            if (next !== filters) setFilters(next)
            let open = reveal(graph, expanded, id)
            const edge = edgeId
                ? graph.edges.find((entry) => entry.id === edgeId)
                : undefined
            if (edge)
                open = reveal(graph, reveal(graph, open, edge.from), edge.to)
            setExpanded(open)
            setSelected(id)
            setPanel('node')
            setHighlightIds(null)
            nonce.current += 1
            setFocus(
                edge
                    ? { id, nonce: nonce.current, edgeId: edge.id }
                    : { id, nonce: nonce.current }
            )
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
        if (state.focus === '' && pendingFocus.current === '')
            lastFocus.current = ''
        const wanted = pendingFocus.current
        if (!graph || wanted === '' || wanted === lastFocus.current) return
        lastFocus.current = wanted
        pendingFocus.current = ''
        focusNode(wanted)
    }, [graph, state.focus, focusNode])

    // A search narrows the graph to matches and their ancestors; open those containers so the
    // matches are actually on screen. Only when the query itself changes, never when the tree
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

    const header = (
        <PageHeader
            title="Infrastructure"
            description="Everything you run, from organization to replica. Select a service to read its stored processes, ports, health and limits."
            actions={
                <SegmentedControl
                    aria-label="View"
                    value={view}
                    onValueChange={(value) => {
                        setView(value === 'list' ? 'list' : 'map')
                    }}
                    options={[
                        { value: 'map', label: 'Map' },
                        { value: 'list', label: 'List' },
                    ]}
                />
            }
        />
    )

    if (isPending) {
        return (
            <PageFrame>
                {header}
                <div
                    role="status"
                    aria-busy="true"
                    className="flex flex-col gap-3"
                >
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

    if (realProjectCount === 0) {
        return (
            <PageFrame>
                {header}
                <div className="border-border bg-card rounded-lg border">
                    <EmptyState
                        title="No group yet"
                        hint="The infrastructure map shows your groups, their services and instances. Add a group backed by a project to see it here."
                        action={
                            <Button asChild variant="primary">
                                <AppLink href={Groups()}>Open groups</AppLink>
                            </Button>
                        }
                    />
                </div>
            </PageFrame>
        )
    }

    const panelBody =
        panel === 'node' ? (
            <InfraSidePanel
                graph={graph}
                state={tree.state}
                nodeId={selected}
                findings={findings}
                onFocus={focusNode}
                onSelect={onSelect}
                onAddGroup={openAddGroup}
                onAddService={openAddService}
                onHighlight={setHighlightIds}
                highlighting={highlightIds !== null}
            />
        ) : panel === 'findings' ? (
            <InfraFindingsPanel
                findings={findings}
                graph={graph}
                onFocus={focusNode}
            />
        ) : (
            <InfraEventRail
                graph={graph}
                scopeId={selected}
                onFocus={focusNode}
            />
        )

    return (
        <PageFrame>
            {header}

            {notChecked.length > 0 ? (
                <NotChecked sources={notChecked} onRetry={refetch} />
            ) : null}

            <InfraToolbar
                graph={graph}
                filters={filters}
                onFiltersChange={setFilters}
                expanded={expanded}
                onExpandedChange={setExpanded}
                {...(view === 'map'
                    ? {
                          onFit: () => {
                              setFitNonce((value) => value + 1)
                          },
                      }
                    : {})}
            />

            {highlightIds ? (
                <p
                    className="text-muted-foreground flex items-center gap-3 text-sm"
                    role="status"
                >
                    Highlighting {String(highlightIds.length)}{' '}
                    {highlightIds.length === 1 ? 'thing' : 'things'}; the rest
                    is dimmed.
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            setHighlightIds(null)
                        }}
                    >
                        Clear highlight
                    </Button>
                </p>
            ) : null}

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
                {view === 'map' ? (
                    <InfraCanvas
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

                <aside
                    aria-label="Details"
                    className="border-border bg-card flex flex-col overflow-hidden rounded-lg border lg:h-[70dvh]"
                >
                    <div className="border-border border-b p-2">
                        <SegmentedControl
                            aria-label="Panel"
                            size="sm"
                            value={panel}
                            onValueChange={(value) => {
                                setPanel(
                                    value === 'node' || value === 'events'
                                        ? value
                                        : 'findings'
                                )
                            }}
                            options={[
                                { value: 'node', label: 'Selection' },
                                {
                                    value: 'findings',
                                    label: (
                                        <span className="flex items-center gap-1.5">
                                            Findings
                                            <CountBadge
                                                count={
                                                    counts.danger +
                                                    counts.warn +
                                                    counts.info
                                                }
                                            />
                                        </span>
                                    ),
                                },
                                { value: 'events', label: 'Events' },
                            ]}
                        />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {panelBody}
                    </div>
                </aside>
            </div>

            <CreateServiceSheet
                open={addServiceGroup !== null}
                onOpenChange={(open) => {
                    if (!open) setAddServiceGroup(null)
                }}
                groupId={addServiceGroup ?? undefined}
            />
            <NewGroupSheet
                open={newGroupParent !== null}
                onOpenChange={(open) => {
                    if (!open) setNewGroupParent(null)
                }}
                parentId={newGroupParent ?? undefined}
                onCreated={(path) => {
                    router.push(groupHref(path))
                }}
            />
        </PageFrame>
    )
}
