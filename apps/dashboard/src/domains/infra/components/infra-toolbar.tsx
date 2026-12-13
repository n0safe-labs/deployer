'use client'

import { useMemo, useState } from 'react'

import {
    Button,
    ConfirmDialog,
    SearchInput,
    Switch,
    cn,
} from '@deployer/ui/dashboard'

import { envKindsIn } from '../core/build'
import {
    allowedNodes,
    expandToDepth,
    expansionForMatches,
    visibleGraph,
} from '../core/expand'
import {
    ENV_KINDS,
    type EnvKind,
    type Expansion,
    type InfraFilters,
    type InfraGraph,
} from '../types'

import { defaultExpansion } from './view-model'

/** Above this many nodes "Expand all" asks first: the map becomes a wall. */
export const EXPAND_ALL_LIMIT = 300

export interface InfraToolbarProps {
    graph: InfraGraph
    filters: InfraFilters
    onFiltersChange: (filters: InfraFilters) => void
    expanded: Expansion
    onExpandedChange: (next: Set<string>) => void
    /** Fits the map (a no-op in the list view). */
    onFit?: () => void
    className?: string
}

/**
 * Search, environment kinds, the four view switches and the expansion buttons. It owns nothing:
 * the screen passes filters and expansion and gets changes back, so the map and the list stay in
 * step.
 */
export function InfraToolbar({
    graph,
    filters,
    onFiltersChange,
    expanded,
    onExpandedChange,
    onFit,
    className,
}: InfraToolbarProps) {
    const [confirmAll, setConfirmAll] = useState(false)
    const rootId = useMemo(
        () => graph.nodes.find((node) => node.parentId === null)?.id,
        [graph]
    )
    const present = useMemo(() => envKindsIn(graph), [graph])
    const matchCount = useMemo(
        () =>
            filters.query.trim() === ''
                ? null
                : allowedNodes(graph, filters).matches.size,
        [graph, filters]
    )

    const patch = (change: Partial<InfraFilters>) => {
        onFiltersChange({ ...filters, ...change })
    }

    const search = (query: string) => {
        onFiltersChange({ ...filters, query })
        if (query.trim() === '') return
        // Open every container above a match so the match is on screen.
        const { matches } = allowedNodes(graph, { ...filters, query })
        const open = expansionForMatches(graph, matches)
        const next = new Set(expanded)
        for (const id of open) next.add(id)
        onExpandedChange(next)
    }

    const toggleEnv = (kind: EnvKind) => {
        const on = filters.envKinds.includes(kind)
        patch({
            envKinds: on
                ? filters.envKinds.filter((entry) => entry !== kind)
                : [...filters.envKinds, kind],
        })
    }

    const expandOneLevel = () => {
        const view = visibleGraph(graph, expanded, filters)
        const next = new Set(expanded)
        for (const node of view.byId.values())
            if (node.childCount > 0 && !node.expanded) next.add(node.node.id)
        onExpandedChange(next)
    }
    const expandAll = () => {
        onExpandedChange(expandToDepth(graph, 99))
    }
    const askExpandAll = () => {
        if (graph.nodes.length > EXPAND_ALL_LIMIT) setConfirmAll(true)
        else expandAll()
    }

    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col gap-3 rounded-lg border p-3',
                className
            )}
        >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <SearchInput
                    className="w-full max-w-xs"
                    aria-label="Search the infrastructure"
                    placeholder="Search by name or address"
                    value={filters.query}
                    onValueChange={search}
                    debounceMs={250}
                />
                {present.length > 0 ? (
                    <div
                        role="group"
                        aria-label="Environment kinds"
                        className="flex flex-wrap items-center gap-1.5"
                    >
                        {ENV_KINDS.filter((entry) =>
                            present.includes(entry.value)
                        ).map((entry) => {
                            const on = filters.envKinds.includes(entry.value)
                            return (
                                <button
                                    key={entry.value}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => {
                                        toggleEnv(entry.value)
                                    }}
                                    className={cn(
                                        'h-8 rounded-lg border px-3 text-sm font-medium',
                                        on
                                            ? 'border-foreground/40 bg-muted text-foreground'
                                            : 'border-border text-muted-foreground line-through hover:text-foreground'
                                    )}
                                >
                                    {entry.label}
                                </button>
                            )
                        })}
                    </div>
                ) : null}
                <p aria-live="polite" className="text-muted-foreground text-sm">
                    {matchCount === null
                        ? ''
                        : `${String(matchCount)} ${matchCount === 1 ? 'match' : 'matches'}`}
                </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <Switch
                    checked={filters.showPreviews}
                    onCheckedChange={(showPreviews) => {
                        patch({ showPreviews })
                    }}
                    label="Show previews"
                />
                <Switch
                    checked={filters.showPlatform}
                    onCheckedChange={(showPlatform) => {
                        patch({ showPlatform })
                    }}
                    label="Show platform"
                />
                <Switch
                    checked={filters.showExternal}
                    onCheckedChange={(showExternal) => {
                        patch({ showExternal })
                    }}
                    label="Show external"
                />
                <Switch
                    checked={filters.onlyCrossings}
                    onCheckedChange={(onlyCrossings) => {
                        patch({ onlyCrossings })
                    }}
                    label="Only crossings"
                />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={expandOneLevel}>
                        Expand one level
                    </Button>
                    <Button
                        size="sm"
                        onClick={() => {
                            onExpandedChange(defaultExpansion(rootId))
                        }}
                    >
                        Collapse all
                    </Button>
                    <Button size="sm" onClick={askExpandAll}>
                        Expand all
                    </Button>
                    {onFit ? (
                        <Button size="sm" variant="quiet" onClick={onFit}>
                            Fit
                        </Button>
                    ) : null}
                </div>
            </div>

            <ConfirmDialog
                open={confirmAll}
                onOpenChange={setConfirmAll}
                title={`Open all ${String(graph.nodes.length)} things?`}
                consequence="The map gets very large and may be slow. You can collapse it again at any time."
                confirmLabel="Expand all"
                onConfirm={() => {
                    expandAll()
                    setConfirmAll(false)
                }}
            />
        </div>
    )
}
