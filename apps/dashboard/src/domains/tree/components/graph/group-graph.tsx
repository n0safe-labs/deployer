'use client'

import { Box, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Button, EmptyState, Skeleton } from '@deployer/ui/dashboard'

import {
    InfraCanvas,
    type InfraFocusRequest,
} from '@/domains/infra/components/infra-canvas'
import { scopeGraph } from '@/domains/infra/components/view-model'
import { allowedNodes, expansionForMatches } from '@/domains/infra/core/expand'
import { nodeIds } from '@/domains/infra/types'
import { groupById, pathOfGroup, servicesBelow } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import { useTreeInfraGraph } from '@/domains/tree/hooks/use-tree-graph'

import { GraphControls } from './graph-controls'
import { GraphLegend } from './graph-legend'
import {
    baseExpansion,
    DEFAULT_GRAPH_VIEW,
    envKindsPresent,
    expandOneLevel,
    filtersFor,
    graphStorageKey,
    parseStoredView,
    previewHighlight,
    previewNodeIds,
    serialiseView,
    type GraphView,
} from './graph-model'
import { LinksPanel } from './links-panel'

/** The map's height: tall enough to read, never taller than the screen. */
const MAP_HEIGHT = 'clamp(360px, 68dvh, 720px)'

function GraphSkeleton() {
    return (
        <div role="status" aria-busy="true" className="space-y-4">
            <span className="sr-only">Loading the graph</span>
            <Skeleton className="h-28 w-full" />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <Skeleton className="h-96 w-full" />
                <Skeleton className="h-96 w-full" />
            </div>
        </div>
    )
}

/**
 * What is linked to what, inside one group, and in which environment or mode. The canvas is the
 * infrastructure map scoped to the group; this component owns the view (lens, mode, detail,
 * search), remembers it per group for the session, and keeps the links list in step with the
 * selection.
 */
export function GroupGraph({
    groupId,
    onAddService,
}: {
    groupId: string
    onAddService: () => void
}) {
    const { state } = useTree()
    const graph = useTreeInfraGraph()
    const group = groupById(state, groupId)
    const path = group === undefined ? '' : pathOfGroup(state, group.id)
    const rootId = nodeIds.treeGroup(path)
    const serviceCount = servicesBelow(state, groupId).length

    const [stored, setStored] = useState<GraphView>(DEFAULT_GRAPH_VIEW)
    const [hydratedFor, setHydratedFor] = useState<string | null>(null)
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [focus, setFocus] = useState<InfraFocusRequest | null>(null)
    const [fitNonce, setFitNonce] = useState(0)
    const nonce = useRef(0)
    const initialisedFor = useRef<string | null>(null)
    const seen = useRef<Set<string>>(new Set())
    const lastQuery = useRef('')

    // What was chosen for this group earlier in the session. Read after mount so the server and
    // the first client render agree.
    useEffect(() => {
        let next = DEFAULT_GRAPH_VIEW
        try {
            next =
                parseStoredView(
                    window.sessionStorage.getItem(graphStorageKey(path))
                ) ?? DEFAULT_GRAPH_VIEW
        } catch {
            // Storage can be blocked: start from the calm view.
        }
        initialisedFor.current = null
        lastQuery.current = ''
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the view resets from sessionStorage when the project path changes
        setStored(next)
        setSelectedId(null)
        setFocus(null)
        setHydratedFor(path)
    }, [path])

    useEffect(() => {
        if (hydratedFor !== path) return
        try {
            window.sessionStorage.setItem(
                graphStorageKey(path),
                serialiseView(stored)
            )
        } catch {
            // Not remembered; the view still works.
        }
    }, [hydratedFor, path, stored])

    // What the group really holds decides which choices make sense.
    const present = useMemo(
        () => (graph === null ? [] : envKindsPresent(graph, rootId)),
        [graph, rootId]
    )
    const hasPreviews = useMemo(
        () => graph !== null && previewNodeIds(graph, rootId).length > 0,
        [graph, rootId]
    )
    const view = useMemo<GraphView>(
        () => ({
            ...stored,
            lens:
                stored.lens !== 'all' && !present.includes(stored.lens)
                    ? 'all'
                    : stored.lens,
            mode:
                stored.mode === 'previews' && !hasPreviews
                    ? 'both'
                    : stored.mode,
        }),
        [stored, present, hasPreviews]
    )
    const filters = useMemo(() => filtersFor(view), [view])
    const scoped = useMemo(
        () => (graph === null ? null : scopeGraph(graph, rootId)),
        [graph, rootId]
    )
    const highlight = useMemo(
        () =>
            graph === null ? null : previewHighlight(graph, rootId, view.mode),
        [graph, rootId, view.mode]
    )

    // The first time the graph exists: open what the level of detail asks for. Later, only what
    // is new gets opened, so what the person opened or closed by hand stays that way.
    useEffect(() => {
        if (graph === null || hydratedFor !== path) return
        if (initialisedFor.current !== path) {
            initialisedFor.current = path
            seen.current = new Set(graph.nodes.map((node) => node.id))
            setExpanded(baseExpansion(graph, rootId, stored.detail))
            // The canvas fitted the closed map; fit again once what is open has been laid out.
            setFitNonce((value) => value + 1)
            return
        }
        const fresh = graph.nodes
            .filter((node) => !seen.current.has(node.id))
            .map((node) => node.id)
        if (fresh.length === 0) return
        for (const id of fresh) seen.current.add(id)
        const base = baseExpansion(graph, rootId, stored.detail)
        setExpanded((current) => {
            const next = new Set(current)
            for (const id of fresh) if (base.has(id)) next.add(id)
            return next
        })
    }, [graph, hydratedFor, path, rootId, stored.detail])

    // A search opens the containers above its matches, only when the text itself changes.
    useEffect(() => {
        const query = view.query.trim()
        if (query === '') {
            lastQuery.current = ''
            return
        }
        if (scoped === null || query === lastQuery.current) return
        lastQuery.current = query
        const open = expansionForMatches(
            scoped,
            allowedNodes(scoped, filters).matches
        )
        setExpanded((current) => {
            const next = new Set(current)
            for (const id of open) next.add(id)
            return next
        })
    }, [scoped, filters, view.query])
    const matchCount = useMemo(
        () =>
            scoped === null || view.query.trim() === ''
                ? null
                : allowedNodes(scoped, filters).matches.size,
        [scoped, filters, view.query]
    )

    const change = useCallback(
        (patch: Partial<GraphView>) => {
            setStored((current) => ({ ...current, ...patch }))
            if (patch.detail !== undefined && graph !== null) {
                setExpanded(baseExpansion(graph, rootId, patch.detail))
                setFitNonce((value) => value + 1)
            }
        },
        [graph, rootId]
    )

    const focusNode = useCallback(
        (id: string, edgeId?: string) => {
            const node = graph?.nodes.find((entry) => entry.id === id)
            if (node === undefined) return
            // A node hidden by the lens or the mode has to be let back in before it can be shown.
            setStored((current) => {
                let next = current
                if (
                    node.envKind !== null &&
                    current.lens !== 'all' &&
                    current.lens !== node.envKind
                )
                    next = { ...next, lens: 'all' }
                if (node.previewId !== null && current.mode === 'long-lived')
                    next = { ...next, mode: 'both' }
                return next
            })
            nonce.current += 1
            setFocus(
                edgeId === undefined
                    ? { id, nonce: nonce.current }
                    : { id, nonce: nonce.current, edgeId }
            )
        },
        [graph]
    )

    if (group === undefined) return null
    if (graph === null) return <GraphSkeleton />

    if (serviceCount === 0) {
        return (
            <div className="border-border bg-card rounded-lg border border-dashed">
                <EmptyState
                    icon={Box}
                    title="Add a service to see how things connect"
                    hint="The graph draws every service in this group and below, what each one calls, and where it runs. It is empty until there is a service."
                    action={
                        <Button
                            variant="primary"
                            iconStart={<Plus aria-hidden />}
                            onClick={onAddService}
                        >
                            Add service
                        </Button>
                    }
                />
            </div>
        )
    }

    return (
        <div className="space-y-4">
            <GraphControls
                view={view}
                onViewChange={change}
                envKinds={present}
                hasPreviews={hasPreviews}
                matchCount={matchCount}
                onFit={() => {
                    setFitNonce((value) => value + 1)
                }}
                onExpand={() => {
                    if (scoped !== null)
                        setExpanded(expandOneLevel(scoped, expanded, filters))
                    setFitNonce((value) => value + 1)
                }}
                onCollapse={() => {
                    setExpanded(baseExpansion(graph, rootId, 'services'))
                    setFitNonce((value) => value + 1)
                }}
            />

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0 space-y-4">
                    <InfraCanvas
                        key={rootId}
                        graph={graph}
                        rootId={rootId}
                        filters={filters}
                        onFiltersChange={() => {
                            // The canvas only asks for this from its "Clear filters" button.
                            setStored(DEFAULT_GRAPH_VIEW)
                            setExpanded(
                                baseExpansion(
                                    graph,
                                    rootId,
                                    DEFAULT_GRAPH_VIEW.detail
                                )
                            )
                        }}
                        expanded={expanded}
                        onExpandedChange={setExpanded}
                        selectedId={selectedId}
                        onSelect={setSelectedId}
                        focusRequest={focus}
                        fitRequest={fitNonce}
                        highlight={highlight}
                        height={MAP_HEIGHT}
                    />
                    <GraphLegend />
                </div>
                <LinksPanel
                    graph={graph}
                    rootId={rootId}
                    selectedId={selectedId}
                    onFocus={focusNode}
                    onShowGroup={() => {
                        setSelectedId(null)
                    }}
                    envKinds={filters.envKinds}
                    onlyCrossings={view.onlyCrossings}
                />
            </div>
        </div>
    )
}
