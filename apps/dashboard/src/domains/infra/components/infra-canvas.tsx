'use client'

import { ChevronRight, Crosshair, Minus, Plus } from 'lucide-react'
import {
    memo,
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type PointerEvent as ReactPointerEvent,
} from 'react'

import { Button, CountBadge, IconButton, cn } from '@deployer/ui/dashboard'

import { reveal, toggle, visibleGraph, type VisibleNode } from '../core/expand'
import { anchors, curve, layoutCompound, type Rect } from '../core/layout'
import { DEFAULT_FILTERS } from '../types'

import { ENV_BOX, KindIcon, StatusLine } from './infra-visuals'
import {
    CANVAS_LAYOUT,
    crossingWord,
    defaultExpansion,
    EDGE_DASH,
    EDGE_WIDTH,
    EDGE_WORD,
    ENV_WORD,
    isCrossingEdge,
    isExpansionEqual,
    KIND_WORD,
    scopeGraph,
    summarise,
} from './view-model'

import type { Expansion, InfraFilters, InfraGraph } from '../types'

/**
 * The infrastructure map: a compound graph in a pannable, zoomable viewport.
 *
 * An opened container is a bordered box holding its children; a closed one is a card. Edges are
 * the lifted, merged edges of `visibleGraph`, drawn in an SVG layer between the boxes and the
 * cards. Drag the background to pan, wheel or pinch to zoom, double-click a container to open it
 * and fit it.
 *
 * Other screens mount this component too (the project network page passes `rootId`). The first
 * block of props is the stable contract; the second block is optional wiring the Infrastructure
 * page uses to own the view state (controlled expansion, deep links, highlighting).
 */

export interface InfraFocusRequest {
    /** The node to reveal, select and pan to. */
    id: string
    /** Change it to ask again for the same node. */
    nonce: number
    /** A raw edge id to emphasise (a finding about a link). Both of its ends are revealed. */
    edgeId?: string
}

export interface InfraCanvasProps {
    graph: InfraGraph
    /** Show only this subtree (and the other ends of the edges that touch it), the root opened. */
    rootId?: string
    /** Ids opened at the start. Default: the organization, or the root when `rootId` is set. */
    initialExpanded?: Iterable<string>
    filters?: InfraFilters
    onFiltersChange?: (filters: InfraFilters) => void
    selectedId?: string | null
    onSelect?: (id: string | null) => void
    /** A CSS height or a number of pixels. Default `70dvh`. */
    height?: number | string
    className?: string

    // Optional wiring for a screen that owns the view state.
    expanded?: Expansion
    onExpandedChange?: (next: Set<string>) => void
    focusRequest?: InfraFocusRequest | null
    /** Change it to fit the whole map into view. */
    fitRequest?: number
    /** Dim everything except these ids (and what contains them). */
    highlight?: ReadonlySet<string> | null
}

const MIN_K = 0.15
const MAX_K = 2.5
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k))

function contains(outer: Rect, inner: Rect): boolean {
    return (
        inner.x >= outer.x &&
        inner.y >= outer.y &&
        inner.x + inner.w <= outer.x + outer.w &&
        inner.y + inner.h <= outer.y + outer.h
    )
}

interface View {
    x: number
    y: number
    k: number
}

type Pending = { id: string; mode: 'pan' | 'fit' } | null

export function InfraCanvas({
    graph,
    rootId,
    initialExpanded,
    filters: filtersProp,
    onFiltersChange,
    selectedId: selectedProp,
    onSelect,
    height = '70dvh',
    className,
    expanded: expandedProp,
    onExpandedChange,
    focusRequest,
    fitRequest,
    highlight,
}: InfraCanvasProps) {
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
    const scoped = useMemo(() => scopeGraph(graph, rootId), [graph, rootId])
    const nodeMap = useMemo(
        () => new Map(scoped.nodes.map((node) => [node.id, node])),
        [scoped]
    )

    // ── view state: controlled when the caller passes it, else our own ────────
    const [innerFilters, setInnerFilters] =
        useState<InfraFilters>(DEFAULT_FILTERS)
    const filters = filtersProp ?? innerFilters
    const changeFilters = useCallback(
        (next: InfraFilters) => {
            setInnerFilters(next)
            onFiltersChange?.(next)
        },
        [onFiltersChange]
    )

    const [innerExpanded, setInnerExpanded] = useState<Set<string>>(() =>
        initialExpanded ? new Set(initialExpanded) : defaultExpansion(rootId)
    )
    const expanded: Expansion = expandedProp ?? innerExpanded
    const expandedRef = useRef<Expansion>(expanded)
    useEffect(() => {
        expandedRef.current = expanded
    }, [expanded])
    const setExpanded = useCallback(
        (next: Set<string>) => {
            setInnerExpanded(next)
            onExpandedChange?.(next)
        },
        [onExpandedChange]
    )

    const [innerSelected, setInnerSelected] = useState<string | null>(null)
    const selectedId = selectedProp !== undefined ? selectedProp : innerSelected
    const [focusEdgeId, setFocusEdgeId] = useState<string | null>(null)
    const select = useCallback(
        (id: string | null) => {
            setInnerSelected(id)
            setFocusEdgeId(null)
            onSelect?.(id)
        },
        [onSelect]
    )
    const [dim, setDim] = useState(false)

    // ── the picture ───────────────────────────────────────────────────────────
    const vg = useMemo(
        () => visibleGraph(scoped, expanded, filters),
        [scoped, expanded, filters]
    )
    const layout = useMemo(() => layoutCompound(vg, CANVAS_LAYOUT), [vg])

    const { boxes, cards } = useMemo(() => {
        const boxList: VisibleNode[] = []
        const cardList: VisibleNode[] = []
        const walk = (node: VisibleNode) => {
            if (node.expanded && node.children.length > 0) boxList.push(node)
            else cardList.push(node)
            for (const child of node.children) walk(child)
        }
        for (const root of vg.roots) walk(root)
        return { boxes: boxList, cards: cardList }
    }, [vg])

    /** Which visible node stands for an id: itself, or the nearest drawn ancestor. */
    const representative = useCallback(
        (id: string): string | null => {
            let current: string | null = id
            const guard = new Set<string>()
            while (
                current !== null &&
                !vg.byId.has(current) &&
                !guard.has(current)
            ) {
                guard.add(current)
                current = nodeMap.get(current)?.parentId ?? null
            }
            return current
        },
        [vg, nodeMap]
    )

    const lit = useMemo<Set<string> | null>(() => {
        const base = new Set<string>()
        if (highlight && highlight.size > 0) {
            for (const id of highlight) {
                const rep = representative(id)
                if (rep) base.add(rep)
            }
            if (selectedId) {
                const rep = representative(selectedId)
                if (rep) base.add(rep)
            }
        } else if (dim && selectedId) {
            const rep = representative(selectedId)
            if (!rep) return null
            base.add(rep)
            for (const edge of vg.edges) {
                if (edge.from === rep) base.add(edge.to)
                if (edge.to === rep) base.add(edge.from)
            }
        } else return null
        // The boxes that hold a lit node stay lit.
        for (const id of [...base]) {
            let current = nodeMap.get(id)?.parentId ?? null
            const guard = new Set<string>()
            while (current !== null && !guard.has(current)) {
                guard.add(current)
                if (vg.byId.has(current)) base.add(current)
                current = nodeMap.get(current)?.parentId ?? null
            }
        }
        return base
    }, [highlight, dim, selectedId, representative, vg, nodeMap])

    const selectedRep = selectedId ? representative(selectedId) : null

    const focusedEdge = useMemo(() => {
        if (!focusEdgeId) return null
        const raw = scoped.edges.find((edge) => edge.id === focusEdgeId)
        if (!raw) return null
        const from = representative(raw.from)
        const to = representative(raw.to)
        return (
            vg.edges.find(
                (edge) =>
                    edge.kind === raw.kind &&
                    edge.from === from &&
                    edge.to === to
            )?.id ?? null
        )
    }, [focusEdgeId, scoped, representative, vg])

    const shapes = useMemo(() => {
        const pairs = new Map<string, number>()
        const out: {
            id: string
            d: string
            mid: { x: number; y: number }
            edge: (typeof vg.edges)[number]
        }[] = []
        for (const edge of vg.edges) {
            const a = layout.rects.get(edge.from)
            const b = layout.rects.get(edge.to)
            if (!a || !b || contains(a, b) || contains(b, a)) continue
            const key = [edge.from, edge.to].sort().join('>')
            const index = pairs.get(key) ?? 0
            pairs.set(key, index + 1)
            const ends = anchors(a, b)
            const dx = ends.b.x - ends.a.x
            const dy = ends.b.y - ends.a.y
            const length = Math.hypot(dx, dy) || 1
            const shift = Math.ceil(index / 2) * 10 * (index % 2 === 1 ? 1 : -1)
            const ox = (-dy / length) * shift
            const oy = (dx / length) * shift
            const p = { x: ends.a.x + ox, y: ends.a.y + oy }
            const q = { x: ends.b.x + ox, y: ends.b.y + oy }
            out.push({
                id: edge.id,
                d: curve(p, q),
                mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
                edge,
            })
        }
        return out
    }, [vg, layout])

    // ── the viewport ──────────────────────────────────────────────────────────
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const [size, setSize] = useState({ w: 0, h: 0 })
    const [view, setView] = useState<View>({ x: 24, y: 24, k: 1 })
    const viewRef = useRef(view)
    useEffect(() => {
        viewRef.current = view
    }, [view])
    const [panning, setPanning] = useState(false)
    const [pending, setPending] = useState<Pending>(null)

    useEffect(() => {
        const el = viewportRef.current
        if (!el) return
        const measure = () => {
            setSize({ w: el.clientWidth, h: el.clientHeight })
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => {
            observer.disconnect()
        }
    }, [])

    const fitRect = useCallback(
        (rect: Rect, maxK = 1.25) => {
            if (size.w === 0 || rect.w <= 0 || rect.h <= 0) return
            const pad = 48
            const k = clampK(
                Math.min(
                    (size.w - pad * 2) / rect.w,
                    (size.h - pad * 2) / rect.h,
                    maxK
                )
            )
            setView({
                k,
                x: (size.w - rect.w * k) / 2 - rect.x * k,
                y: (size.h - rect.h * k) / 2 - rect.y * k,
            })
        },
        [size]
    )
    const fitRectRef = useRef(fitRect)
    useEffect(() => {
        fitRectRef.current = fitRect
    }, [fitRect])
    const fitAll = useCallback(() => {
        fitRectRef.current({
            x: 0,
            y: 0,
            w: layout.width,
            h: layout.height,
        })
    }, [layout])

    // Fit once when the graph (or the scope) first has a size to fit into.
    const fittedFor = useRef<InfraGraph | null>(null)
    useEffect(() => {
        if (size.w === 0 || layout.width === 0) return
        if (fittedFor.current === scoped) return
        fittedFor.current = scoped
        fitRectRef.current({ x: 0, y: 0, w: layout.width, h: layout.height })
    }, [size.w, layout, scoped])

    const lastFit = useRef(fitRequest)
    useEffect(() => {
        if (fitRequest === undefined || lastFit.current === fitRequest) return
        lastFit.current = fitRequest
        fitAll()
    }, [fitRequest, fitAll])

    // A focus request: open what hides the node, select it, then pan to it once laid out.
    const lastNonce = useRef<number | null>(null)
    useEffect(() => {
        if (!focusRequest || lastNonce.current === focusRequest.nonce) return
        lastNonce.current = focusRequest.nonce
        const ids = [focusRequest.id]
        const rawEdge = focusRequest.edgeId
            ? scoped.edges.find((edge) => edge.id === focusRequest.edgeId)
            : undefined
        if (rawEdge) ids.push(rawEdge.from, rawEdge.to)
        let next = new Set<string>(expandedRef.current)
        for (const id of ids) next = reveal(scoped, next, id)
        if (!isExpansionEqual(next, expandedRef.current)) setExpanded(next)
        setInnerSelected(focusRequest.id)
        onSelect?.(focusRequest.id)
        setFocusEdgeId(rawEdge ? rawEdge.id : null)
        setPending({ id: focusRequest.id, mode: 'pan' })
    }, [focusRequest, scoped, setExpanded, onSelect])

    useEffect(() => {
        if (!pending || size.w === 0) return
        const rect =
            layout.rects.get(pending.id) ??
            (() => {
                const rep = representative(pending.id)
                return rep ? layout.rects.get(rep) : undefined
            })()
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the viewport effect consumes a pending focus request once layout is measured
        setPending(null)
        if (!rect) return
        if (pending.mode === 'fit') {
            fitRectRef.current(rect, 1.4)
            return
        }
        const k = Math.min(1.25, Math.max(viewRef.current.k, 0.7))
        setView({
            k,
            x: size.w / 2 - (rect.x + rect.w / 2) * k,
            y: size.h / 2 - (rect.y + rect.h / 2) * k,
        })
    }, [pending, layout, size, representative])

    const zoomBy = useCallback((factor: number, px: number, py: number) => {
        setView((current) => {
            const k = clampK(current.k * factor)
            const ratio = k / current.k
            return {
                k,
                x: px - (px - current.x) * ratio,
                y: py - (py - current.y) * ratio,
            }
        })
    }, [])

    useEffect(() => {
        const el = viewportRef.current
        if (!el) return
        const onWheel = (event: WheelEvent) => {
            event.preventDefault()
            const box = el.getBoundingClientRect()
            const unit = event.deltaMode === 1 ? 16 : 1
            const factor = Math.exp(
                -event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0016)
            )
            zoomBy(factor, event.clientX - box.left, event.clientY - box.top)
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => {
            el.removeEventListener('wheel', onWheel)
        }
    }, [zoomBy])

    const pointers = useRef(new Map<number, { x: number; y: number }>())
    const drag = useRef<{
        x: number
        y: number
        vx: number
        vy: number
        moved: boolean
    } | null>(null)
    const pinch = useRef<{ dist: number; view: View } | null>(null)
    const moved = useRef(false)

    const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        pointers.current.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
        })
        moved.current = false
        if (pointers.current.size === 1) {
            drag.current = {
                x: event.clientX,
                y: event.clientY,
                vx: viewRef.current.x,
                vy: viewRef.current.y,
                moved: false,
            }
        } else if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()]
            if (a && b)
                pinch.current = {
                    dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
                    view: viewRef.current,
                }
            drag.current = null
            moved.current = true
        }
    }
    const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!pointers.current.has(event.pointerId)) return
        pointers.current.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
        })
        if (pointers.current.size === 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()]
            const box = event.currentTarget.getBoundingClientRect()
            if (!a || !b) return
            const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
            const start = pinch.current.view
            const k = clampK(start.k * (dist / pinch.current.dist))
            const cx = (a.x + b.x) / 2 - box.left
            const cy = (a.y + b.y) / 2 - box.top
            const ratio = k / start.k
            setView({
                k,
                x: cx - (cx - start.x) * ratio,
                y: cy - (cy - start.y) * ratio,
            })
            return
        }
        const d = drag.current
        if (!d) return
        const dx = event.clientX - d.x
        const dy = event.clientY - d.y
        if (!d.moved && Math.hypot(dx, dy) > 4) {
            d.moved = true
            moved.current = true
            event.currentTarget.setPointerCapture(event.pointerId)
            setPanning(true)
        }
        if (d.moved)
            setView((current) => ({ ...current, x: d.vx + dx, y: d.vy + dy }))
    }
    const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
        pointers.current.delete(event.pointerId)
        if (pointers.current.size < 2) pinch.current = null
        if (pointers.current.size === 0) {
            drag.current = null
            setPanning(false)
        }
    }
    const onViewportClick = () => {
        if (moved.current) {
            moved.current = false
            return
        }
        select(null)
    }

    // ── actions ───────────────────────────────────────────────────────────────
    const onToggle = useCallback(
        (id: string) => {
            setExpanded(toggle(expandedRef.current, id))
        },
        [setExpanded]
    )
    const onOpenFit = useCallback(
        (id: string, isOpen: boolean) => {
            if (!isOpen) setExpanded(new Set(expandedRef.current).add(id))
            setPending({ id, mode: 'fit' })
        },
        [setExpanded]
    )

    const firstId = vg.roots[0]?.node.id ?? null
    const tabStop = selectedRep ?? firstId
    const centerZoom = (factor: number) => {
        zoomBy(factor, size.w / 2, size.h / 2)
    }
    const showLabels = view.k >= 0.45
    const empty = vg.roots.length === 0

    return (
        <div
            className={cn(
                'border-border bg-background relative overflow-hidden rounded-lg border',
                className
            )}
            style={{ height, minHeight: 320 }}
        >
            <div
                ref={viewportRef}
                role="region"
                aria-label="Infrastructure map. The same things are available as a list: use the Map and List switch."
                data-testid="infra-viewport"
                className={cn(
                    'absolute inset-0 touch-none select-none',
                    panning ? 'cursor-grabbing' : 'cursor-grab'
                )}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
                onClick={onViewportClick}
                style={{
                    backgroundImage:
                        'radial-gradient(var(--border) 1px, transparent 1px)',
                    backgroundSize: `${String(24 * view.k)}px ${String(24 * view.k)}px`,
                    backgroundPosition: `${String(view.x)}px ${String(view.y)}px`,
                }}
            >
                <div
                    className="absolute top-0 left-0 origin-top-left"
                    style={{
                        width: layout.width,
                        height: layout.height,
                        transform: `translate(${String(view.x)}px, ${String(view.y)}px) scale(${String(view.k)})`,
                    }}
                >
                    {boxes.map((node) => {
                        const rect = layout.rects.get(node.node.id)
                        if (!rect) return null
                        return (
                            <NodeBox
                                key={node.node.id}
                                vnode={node}
                                rect={rect}
                                selected={selectedRep === node.node.id}
                                matched={vg.matches.has(node.node.id)}
                                dimmed={lit !== null && !lit.has(node.node.id)}
                                tabbable={tabStop === node.node.id}
                                onSelect={select}
                                onToggle={onToggle}
                                onOpenFit={onOpenFit}
                            />
                        )
                    })}

                    <svg
                        aria-hidden
                        className="pointer-events-none absolute top-0 left-0 overflow-visible"
                        width={layout.width}
                        height={layout.height}
                    >
                        <defs>
                            {(['muted', 'fault', 'hot'] as const).map(
                                (tone) => (
                                    <marker
                                        key={tone}
                                        id={`${uid}-${tone}`}
                                        viewBox="0 0 10 10"
                                        refX="9"
                                        refY="5"
                                        markerWidth="9"
                                        markerHeight="9"
                                        markerUnits="userSpaceOnUse"
                                        orient="auto"
                                    >
                                        <path
                                            d="M0 1 10 5 0 9z"
                                            className={
                                                tone === 'fault'
                                                    ? 'fill-fault'
                                                    : tone === 'hot'
                                                      ? 'fill-foreground'
                                                      : 'fill-muted-foreground'
                                            }
                                        />
                                    </marker>
                                )
                            )}
                        </defs>
                        {shapes.map(({ id, d, mid, edge }) => {
                            const crossing = isCrossingEdge(edge)
                            const touchesSelection =
                                selectedRep !== null &&
                                (edge.from === selectedRep ||
                                    edge.to === selectedRep)
                            const hot = touchesSelection || focusedEdge === id
                            const faded =
                                lit !== null
                                    ? !(lit.has(edge.from) && lit.has(edge.to))
                                    : selectedRep !== null &&
                                      dim &&
                                      !touchesSelection
                            const tone = crossing
                                ? 'fault'
                                : hot
                                  ? 'hot'
                                  : 'muted'
                            const width =
                                EDGE_WIDTH[edge.kind] *
                                (crossing ? 1.8 : 1) *
                                (hot ? 1.4 : 1)
                            const label =
                                edge.count > 1
                                    ? `${String(edge.count)} links`
                                    : edge.label
                            const crossingText = crossingWord(edge)
                            return (
                                <g key={id} opacity={faded ? 0.15 : 1}>
                                    <title>{`${EDGE_WORD[edge.kind]}${label ? `: ${label}` : ''}${crossingText ? `. ${crossingText}.` : ''}`}</title>
                                    <path
                                        d={d}
                                        fill="none"
                                        strokeWidth={width}
                                        strokeDasharray={EDGE_DASH[edge.kind]}
                                        strokeLinecap="round"
                                        className={
                                            tone === 'fault'
                                                ? 'stroke-fault'
                                                : tone === 'hot'
                                                  ? 'stroke-foreground'
                                                  : 'stroke-muted-foreground'
                                        }
                                        markerEnd={`url(#${uid}-${tone})`}
                                    />
                                    {crossing ? (
                                        <g
                                            transform={`translate(${String(mid.x)} ${String(mid.y)})`}
                                        >
                                            <path
                                                d="M0-8 8 0 0 8-8 0z"
                                                className="fill-fault"
                                            />
                                            <text
                                                y="3.5"
                                                textAnchor="middle"
                                                className="fill-background text-[10px] font-bold"
                                            >
                                                !
                                            </text>
                                        </g>
                                    ) : null}
                                    {showLabels && label !== '' ? (
                                        <text
                                            x={mid.x}
                                            y={mid.y + (crossing ? 20 : -6)}
                                            textAnchor="middle"
                                            className={cn(
                                                'stroke-background text-[11px]',
                                                crossing
                                                    ? 'fill-fault font-medium'
                                                    : 'fill-foreground'
                                            )}
                                            strokeWidth={3}
                                            style={{ paintOrder: 'stroke' }}
                                        >
                                            {label}
                                        </text>
                                    ) : null}
                                </g>
                            )
                        })}
                    </svg>

                    {cards.map((node) => {
                        const rect = layout.rects.get(node.node.id)
                        if (!rect) return null
                        return (
                            <NodeCard
                                key={node.node.id}
                                vnode={node}
                                rect={rect}
                                selected={selectedRep === node.node.id}
                                matched={vg.matches.has(node.node.id)}
                                dimmed={lit !== null && !lit.has(node.node.id)}
                                tabbable={tabStop === node.node.id}
                                onSelect={select}
                                onToggle={onToggle}
                                onOpenFit={onOpenFit}
                            />
                        )
                    })}
                </div>
            </div>

            {empty ? (
                <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
                    <div className="bg-card border-border pointer-events-auto max-w-sm rounded-lg border p-4">
                        <p className="font-medium">Nothing to draw</p>
                        <p className="text-muted-foreground mt-1">
                            The filters hide everything in this view.
                        </p>
                        <Button
                            size="sm"
                            className="mt-3"
                            onClick={() => {
                                changeFilters(DEFAULT_FILTERS)
                            }}
                        >
                            Clear filters
                        </Button>
                    </div>
                </div>
            ) : null}

            <div
                role="toolbar"
                aria-label="Map view"
                className="bg-card border-border absolute top-3 right-3 flex items-center gap-1 rounded-lg border p-1"
            >
                <IconButton
                    size="sm"
                    aria-label="Zoom in"
                    onClick={() => {
                        centerZoom(1.25)
                    }}
                >
                    <Plus />
                </IconButton>
                <IconButton
                    size="sm"
                    aria-label="Zoom out"
                    onClick={() => {
                        centerZoom(0.8)
                    }}
                >
                    <Minus />
                </IconButton>
                <Button size="sm" variant="quiet" onClick={fitAll}>
                    Fit
                </Button>
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => {
                        setView({ x: 24, y: 24, k: 1 })
                    }}
                >
                    Reset
                </Button>
                <IconButton
                    size="sm"
                    aria-label={
                        dim
                            ? 'Show everything'
                            : 'Dim what is not linked to the selection'
                    }
                    aria-pressed={dim}
                    variant={dim ? 'secondary' : 'quiet'}
                    onClick={() => {
                        setDim((value) => !value)
                    }}
                >
                    <Crosshair />
                </IconButton>
            </div>

            <details className="bg-card border-border absolute bottom-3 left-3 max-w-[calc(100%-1.5rem)] rounded-lg border text-xs">
                <summary className="text-muted-foreground hover:text-foreground cursor-pointer px-3 py-1.5 font-medium">
                    Legend
                </summary>
                <ul className="grid gap-1.5 px-3 pt-1 pb-2.5">
                    {(
                        [
                            'routes',
                            'binds',
                            'uses',
                            'deploys',
                            'previews',
                            'tool',
                        ] as const
                    ).map((kind) => (
                        <li key={kind} className="flex items-center gap-2">
                            <svg
                                aria-hidden
                                width="30"
                                height="8"
                                className="stroke-muted-foreground shrink-0"
                            >
                                <line
                                    x1="1"
                                    y1="4"
                                    x2="29"
                                    y2="4"
                                    strokeWidth={EDGE_WIDTH[kind]}
                                    strokeDasharray={EDGE_DASH[kind]}
                                />
                            </svg>
                            <span>{EDGE_WORD[kind]}</span>
                        </li>
                    ))}
                    <li className="flex items-center gap-2">
                        <svg
                            aria-hidden
                            width="30"
                            height="14"
                            className="shrink-0"
                        >
                            <line
                                x1="1"
                                y1="7"
                                x2="29"
                                y2="7"
                                strokeWidth="3"
                                className="stroke-fault"
                            />
                            <path
                                d="M15 0 22 7 15 14 8 7z"
                                className="fill-fault"
                            />
                        </svg>
                        <span>Crosses a boundary</span>
                    </li>
                </ul>
            </details>

            {vg.hiddenByFilters > 0 ? (
                <p className="text-muted-foreground bg-card border-border absolute right-3 bottom-3 rounded-lg border px-2 py-1 text-xs">
                    {String(vg.hiddenByFilters)} hidden by filters
                </p>
            ) : null}
        </div>
    )
}

// ── nodes ────────────────────────────────────────────────────────────────────

interface NodeProps {
    vnode: VisibleNode
    rect: Rect
    selected: boolean
    matched: boolean
    dimmed: boolean
    tabbable: boolean
    onSelect: (id: string | null) => void
    onToggle: (id: string) => void
    onOpenFit: (id: string, isOpen: boolean) => void
}

function nodeLabel(vnode: VisibleNode): string {
    const { node } = vnode
    const env =
        node.envKind !== null && node.kind === 'environment'
            ? `${ENV_WORD[node.envKind]} environment`
            : KIND_WORD[node.kind]
    return `${node.label}, ${env}`
}

function keyHandler(vnode: VisibleNode, props: NodeProps) {
    return (event: KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget) return
        const id = vnode.node.id
        if (event.key === 'Enter') {
            event.preventDefault()
            props.onSelect(id)
        } else if (event.key === ' ' && vnode.childCount > 0) {
            event.preventDefault()
            props.onToggle(id)
        } else if (
            event.key === 'ArrowRight' &&
            vnode.childCount > 0 &&
            !vnode.expanded
        ) {
            event.preventDefault()
            props.onToggle(id)
        } else if (event.key === 'ArrowLeft' && vnode.expanded) {
            event.preventDefault()
            props.onToggle(id)
        }
    }
}

function EventDot({ count }: { count: number }) {
    if (count === 0) return null
    return (
        <span
            className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs"
            title={`${String(count)} event${count === 1 ? '' : 's'}`}
        >
            <span
                aria-hidden
                className="bg-foreground/70 size-1.5 rounded-full"
            />
            {count}
            <span className="sr-only"> events</span>
        </span>
    )
}

function Chevron({
    open,
    id,
    onToggle,
}: {
    open: boolean
    id: string
    onToggle: (id: string) => void
}) {
    return (
        <span
            aria-hidden
            className="text-muted-foreground hover:bg-muted hover:text-foreground -ml-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md"
            onPointerDown={(event) => {
                event.stopPropagation()
            }}
            onClick={(event) => {
                event.stopPropagation()
                onToggle(id)
            }}
            onDoubleClick={(event) => {
                event.stopPropagation()
            }}
        >
            <ChevronRight className={cn('size-4', open && 'rotate-90')} />
        </span>
    )
}

const NodeCard = memo(function NodeCard(props: NodeProps) {
    const {
        vnode,
        rect,
        selected,
        matched,
        dimmed,
        tabbable,
        onSelect,
        onOpenFit,
    } = props
    const { node } = vnode
    const container = vnode.childCount > 0
    const summary = summarise(vnode.below)
    const envWord =
        node.kind === 'environment' && node.envKind !== null
            ? ENV_WORD[node.envKind]
            : null
    const line2 = envWord
        ? summary
            ? `${envWord} · ${summary}`
            : envWord
        : container
          ? summary
          : node.sublabel
    const showStatus = vnode.worst !== 'unknown' || !container
    return (
        <div
            role="button"
            tabIndex={tabbable ? 0 : -1}
            aria-label={nodeLabel(vnode)}
            aria-pressed={selected}
            aria-expanded={container ? false : undefined}
            data-node={node.id}
            title={`${node.label}${node.sublabel ? `: ${node.sublabel}` : ''}`}
            className={cn(
                'bg-card absolute flex cursor-pointer flex-col justify-between rounded-lg border px-3 py-2 text-left',
                node.kind === 'environment' && node.envKind !== null
                    ? ENV_BOX[node.envKind]
                    : 'border-border',
                node.scope === 'external' && 'border-dashed',
                node.scope === 'platform' && 'bg-muted/60',
                matched && 'border-primary border-2',
                selected && 'ring-foreground ring-2',
                dimmed && 'opacity-25'
            )}
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
            onPointerDown={(event) => {
                event.stopPropagation()
            }}
            onClick={(event) => {
                event.stopPropagation()
                onSelect(node.id)
            }}
            onDoubleClick={(event) => {
                event.stopPropagation()
                if (container) onOpenFit(node.id, false)
            }}
            onKeyDown={keyHandler(vnode, props)}
        >
            <div className="flex items-center gap-2">
                {container ? (
                    <Chevron
                        open={false}
                        id={node.id}
                        onToggle={props.onToggle}
                    />
                ) : null}
                <KindIcon kind={node.kind} className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {node.label}
                </span>
                {container ? <CountBadge count={vnode.childCount} /> : null}
            </div>
            <p className="text-muted-foreground truncate text-xs">{line2}</p>
            <div className="flex items-center justify-between gap-2">
                {showStatus ? <StatusLine status={vnode.worst} /> : <span />}
                <EventDot count={vnode.events} />
            </div>
        </div>
    )
})

const NodeBox = memo(function NodeBox(props: NodeProps) {
    const {
        vnode,
        rect,
        selected,
        matched,
        dimmed,
        tabbable,
        onSelect,
        onOpenFit,
    } = props
    const { node } = vnode
    const envWord =
        node.kind === 'environment' && node.envKind !== null
            ? ENV_WORD[node.envKind]
            : null
    return (
        <div
            data-node={node.id}
            className={cn(
                'absolute rounded-lg border',
                node.kind === 'environment' && node.envKind !== null
                    ? ENV_BOX[node.envKind]
                    : node.kind === 'organization'
                      ? 'border-border border-dashed bg-transparent'
                      : 'border-border bg-card/50',
                node.scope === 'platform' && 'bg-muted/40',
                matched && 'border-primary border-2',
                selected && 'ring-foreground ring-2',
                dimmed && 'opacity-25'
            )}
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
            onClick={(event) => {
                event.stopPropagation()
                onSelect(node.id)
            }}
        >
            <div
                role="button"
                tabIndex={tabbable ? 0 : -1}
                aria-label={nodeLabel(vnode)}
                aria-pressed={selected}
                aria-expanded
                className="flex cursor-pointer items-center gap-2 px-3"
                style={{ height: CANVAS_LAYOUT.headerHeight }}
                onDoubleClick={(event) => {
                    event.stopPropagation()
                    onOpenFit(node.id, true)
                }}
                onKeyDown={keyHandler(vnode, props)}
            >
                <Chevron open id={node.id} onToggle={props.onToggle} />
                <KindIcon kind={node.kind} className="text-muted-foreground" />
                <span className="min-w-0 truncate text-sm font-medium">
                    {node.label}
                </span>
                {envWord ? (
                    <span className="border-foreground/30 text-foreground shrink-0 rounded-md border px-1.5 text-xs">
                        {envWord}
                    </span>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-2">
                    {rect.w >= 320 && vnode.worst !== 'unknown' ? (
                        <StatusLine status={vnode.worst} />
                    ) : null}
                    <EventDot count={vnode.events} />
                    <CountBadge count={vnode.childCount} />
                </span>
            </div>
        </div>
    )
})
