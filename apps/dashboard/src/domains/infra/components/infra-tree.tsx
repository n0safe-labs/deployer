'use client'

import { ChevronRight } from 'lucide-react'
import {
    useCallback,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
} from 'react'

import { CountBadge, EmptyState, cn } from '@deployer/ui/dashboard'

import { toggle, visibleGraph, type VisibleNode } from '../core/expand'

import { KindIcon, StatusLine } from './infra-visuals'
import { ENV_WORD, KIND_WORD, scopeGraph, summarise } from './view-model'

import type { Expansion, InfraFilters, InfraGraph } from '../types'

export interface InfraTreeProps {
    graph: InfraGraph
    rootId?: string
    expanded: Expansion
    onExpandedChange: (next: Set<string>) => void
    filters: InfraFilters
    selectedId: string | null
    onSelect: (id: string | null) => void
    className?: string
}

/**
 * The same visible nodes as the map, as a tree you can drive with the keyboard.
 * Up and Down move, Right opens (or steps into), Left closes (or steps out), Space opens or
 * closes, Enter selects, Home and End jump. One row is in the tab order at a time.
 */
export function InfraTree({
    graph,
    rootId,
    expanded,
    onExpandedChange,
    filters,
    selectedId,
    onSelect,
    className,
}: InfraTreeProps) {
    const scoped = useMemo(() => scopeGraph(graph, rootId), [graph, rootId])
    const vg = useMemo(
        () => visibleGraph(scoped, expanded, filters),
        [scoped, expanded, filters]
    )
    const [active, setActive] = useState<string | null>(null)
    const rootRef = useRef<HTMLUListElement | null>(null)

    // Every row in reading order, with its parent, for arrow-key movement.
    const flat = useMemo(() => {
        const rows: { vnode: VisibleNode; parentId: string | null }[] = []
        const walk = (vnode: VisibleNode, parentId: string | null) => {
            rows.push({ vnode, parentId })
            for (const child of vnode.children) walk(child, vnode.node.id)
        }
        for (const root of vg.roots) walk(root, null)
        return rows
    }, [vg])

    const current = flat.find((row) => row.vnode.node.id === active)
        ? active
        : (flat.find((row) => row.vnode.node.id === selectedId)?.vnode.node
              .id ??
          flat[0]?.vnode.node.id ??
          null)

    const moveTo = useCallback((id: string) => {
        setActive(id)
        requestAnimationFrame(() => {
            rootRef.current
                ?.querySelector<HTMLElement>(
                    `[data-row-id="${CSS.escape(id)}"]`
                )
                ?.focus()
        })
    }, [])

    const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
        if (current === null) return
        const index = flat.findIndex((row) => row.vnode.node.id === current)
        const row = flat[index]
        if (!row) return
        const { vnode } = row
        const id = vnode.node.id
        const go = (target: number) => {
            const next = flat[Math.max(0, Math.min(flat.length - 1, target))]
            if (next) moveTo(next.vnode.node.id)
        }
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault()
                go(index + 1)
                break
            case 'ArrowUp':
                event.preventDefault()
                go(index - 1)
                break
            case 'Home':
                event.preventDefault()
                go(0)
                break
            case 'End':
                event.preventDefault()
                go(flat.length - 1)
                break
            case 'ArrowRight':
                event.preventDefault()
                if (vnode.childCount > 0 && !vnode.expanded)
                    onExpandedChange(toggle(expanded, id))
                else if (vnode.expanded && vnode.children[0])
                    moveTo(vnode.children[0].node.id)
                break
            case 'ArrowLeft':
                event.preventDefault()
                if (vnode.expanded) onExpandedChange(toggle(expanded, id))
                else if (row.parentId) moveTo(row.parentId)
                break
            case ' ':
                event.preventDefault()
                if (vnode.childCount > 0) onExpandedChange(toggle(expanded, id))
                break
            case 'Enter':
                event.preventDefault()
                onSelect(id)
                break
            default:
                break
        }
    }

    if (flat.length === 0) {
        return (
            <EmptyState
                className={className}
                title="Nothing to list"
                hint="The filters hide everything in this view."
            />
        )
    }

    const renderNode = (vnode: VisibleNode, level: number) => {
        const { node } = vnode
        const container = vnode.childCount > 0
        const selected = selectedId === node.id
        const envWord =
            node.kind === 'environment' && node.envKind
                ? ENV_WORD[node.envKind]
                : null
        const summary = container ? summarise(vnode.below) : node.sublabel
        return (
            <li key={node.id} role="none">
                <div
                    role="treeitem"
                    aria-level={level}
                    aria-selected={selected}
                    aria-expanded={container ? vnode.expanded : undefined}
                    tabIndex={current === node.id ? 0 : -1}
                    data-row-id={node.id}
                    onFocus={() => {
                        setActive(node.id)
                    }}
                    onClick={() => {
                        setActive(node.id)
                        onSelect(node.id)
                    }}
                    className={cn(
                        'hover:bg-muted/60 flex cursor-pointer items-center gap-2 border-l-2 py-1.5 pr-3 text-sm',
                        selected
                            ? 'border-foreground bg-muted'
                            : 'border-transparent'
                    )}
                    style={{ paddingLeft: 8 + (level - 1) * 20 }}
                >
                    <span
                        aria-hidden
                        className={cn(
                            'text-muted-foreground grid size-6 shrink-0 place-items-center rounded-md',
                            container && 'hover:bg-muted'
                        )}
                        onClick={(event) => {
                            if (!container) return
                            event.stopPropagation()
                            onExpandedChange(toggle(expanded, node.id))
                        }}
                    >
                        {container ? (
                            <ChevronRight
                                className={cn(
                                    'size-4',
                                    vnode.expanded && 'rotate-90'
                                )}
                            />
                        ) : null}
                    </span>
                    <KindIcon
                        kind={node.kind}
                        className="text-muted-foreground"
                    />
                    <span className="min-w-0 truncate font-medium">
                        {node.label}
                    </span>
                    <span className="text-muted-foreground hidden min-w-0 truncate text-xs sm:inline">
                        {envWord
                            ? `${envWord}${summary ? ' · ' : ''}`
                            : `${KIND_WORD[node.kind]}${summary ? ' · ' : ''}`}
                        {summary}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-3">
                        {vnode.events > 0 ? (
                            <span className="text-muted-foreground text-xs">
                                {vnode.events}{' '}
                                {vnode.events === 1 ? 'event' : 'events'}
                            </span>
                        ) : null}
                        {vnode.worst !== 'unknown' || !container ? (
                            <StatusLine status={vnode.worst} />
                        ) : null}
                        {container ? (
                            <CountBadge count={vnode.childCount} />
                        ) : null}
                    </span>
                </div>
                {vnode.expanded ? (
                    <ul role="group" className="m-0 list-none p-0">
                        {vnode.children.map((child) =>
                            renderNode(child, level + 1)
                        )}
                    </ul>
                ) : null}
            </li>
        )
    }

    return (
        <ul
            ref={rootRef}
            role="tree"
            aria-label="Infrastructure"
            onKeyDown={onKeyDown}
            className={cn('m-0 list-none overflow-auto p-1', className)}
        >
            {vg.roots.map((root) => renderNode(root, 1))}
        </ul>
    )
}
