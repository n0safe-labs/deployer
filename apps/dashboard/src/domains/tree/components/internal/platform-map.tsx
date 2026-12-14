'use client'

/* eslint-disable @typescript-eslint/prefer-optional-chain -- the CI Bun linter flags the layout accessors differently from the local version. */

import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
} from 'react'

import { Button, cn, Panel, StatusMark } from '@deployer/ui/dashboard'

import type {
    InternalLink,
    InternalService,
} from '@/domains/topology/detect-match/internal'

import {
    blastRadius,
    blastSentence,
    HEALTH_TONE,
    healthOf,
    healthWord,
    KIND_DASH,
    KIND_LABEL,
    KIND_ORDER,
    lanesOf,
    linksOf,
    mainPortLabel,
    replicasLabel,
    type LinkKind,
} from './platform-model'

/**
 * The platform as layers: the edge on top, the data at the bottom, each service a card, every
 * link a curve between two cards. The layout is plain HTML (lanes of wrapping cards); the curves
 * are drawn in an absolutely positioned SVG behind the cards, from positions measured after each
 * layout. Kinds differ by dash pattern and by a text label, never by colour alone.
 */

interface Box {
    x: number
    y: number
    w: number
    h: number
}

type Side = 'top' | 'bottom' | 'right'

interface Edge {
    key: string
    link: InternalLink
    d: string
    arrow: string
    labelAt: { x: number; y: number }
}

const NARROW_BELOW = 640

const KIND_TEXT: Record<LinkKind, string> = {
    http: 'text-foreground',
    database: 'text-live',
    cache: 'text-muted-foreground',
    mesh: 'text-live',
    socket: 'text-foreground',
    route: 'text-muted-foreground',
}

const edgeKey = (link: InternalLink): string =>
    `${link.from}>${link.to}:${link.kind}:${link.label}`

function sameBoxes(a: Record<string, Box>, b: Record<string, Box>): boolean {
    const keys = Object.keys(b)
    if (keys.length !== Object.keys(a).length) return false
    return keys.every((key) => {
        const x = a[key]
        const y = b[key]
        if (x === undefined || y === undefined) return false
        return x.x === y.x && x.y === y.y && x.w === y.w && x.h === y.h
    })
}

function round(value: number): number {
    return Math.round(value * 10) / 10
}

/** Where each link leaves and arrives, spread along the side so edges to one card do not stack. */
function computeEdges(
    links: readonly InternalLink[],
    boxes: Record<string, Box>,
    narrow: boolean
): Edge[] {
    interface Draft {
        link: InternalLink
        a: Box
        b: Box
        sa: Side
        sb: Side
    }
    const drafts: Draft[] = []
    for (const link of links) {
        const a = boxes[link.from]
        const b = boxes[link.to]
        if (!a || !b) continue
        let sa: Side = 'top'
        let sb: Side = 'top'
        if (narrow) {
            sa = 'right'
            sb = 'right'
        } else if (b.y >= a.y + a.h - 4) {
            sa = 'bottom'
            sb = 'top'
        } else if (b.y + b.h <= a.y + 4) {
            sa = 'top'
            sb = 'bottom'
        }
        drafts.push({ link, a, b, sa, sb })
    }

    // Slots: for each card side, the ends that touch it ordered by where the other end is.
    const slots = new Map<string, { id: string; order: number }[]>()
    const addSlot = (name: string, side: Side, id: string, order: number) => {
        const key = `${name}:${side}`
        slots.set(key, [...(slots.get(key) ?? []), { id, order }])
    }
    drafts.forEach((draft, index) => {
        const centre = (box: Box) =>
            narrow ? box.y + box.h / 2 : box.x + box.w / 2
        addSlot(
            draft.link.from,
            draft.sa,
            `${String(index)}:from`,
            centre(draft.b)
        )
        addSlot(draft.link.to, draft.sb, `${String(index)}:to`, centre(draft.a))
    })
    const fraction = (name: string, side: Side, id: string): number => {
        const list = [...(slots.get(`${name}:${side}`) ?? [])].sort(
            (p, q) => p.order - q.order
        )
        const at = list.findIndex((slot) => slot.id === id)
        return (at + 1) / (list.length + 1)
    }
    const point = (
        box: Box,
        side: Side,
        f: number
    ): { x: number; y: number } => {
        if (side === 'right')
            return { x: box.x + box.w, y: box.y + box.h * (0.2 + 0.6 * f) }
        return {
            x: box.x + box.w * (0.12 + 0.76 * f),
            y: side === 'top' ? box.y : box.y + box.h,
        }
    }

    return drafts.map((draft, index) => {
        const p1 = point(
            draft.a,
            draft.sa,
            fraction(draft.link.from, draft.sa, `${String(index)}:from`)
        )
        const p2 = point(
            draft.b,
            draft.sb,
            fraction(draft.link.to, draft.sb, `${String(index)}:to`)
        )
        let c1: { x: number; y: number }
        let c2: { x: number; y: number }
        let arrow: string
        if (draft.sa === 'right') {
            const bulge = 20 + Math.min(Math.abs(p2.y - p1.y) / 8, 36)
            c1 = { x: p1.x + bulge, y: p1.y }
            c2 = { x: p2.x + bulge, y: p2.y }
            arrow = `${f(p2.x)},${f(p2.y)} ${f(p2.x + 8)},${f(p2.y - 4)} ${f(p2.x + 8)},${f(p2.y + 4)}`
        } else {
            const same = draft.sa === draft.sb
            const lift = same
                ? 36 + Math.min(Math.abs(p2.x - p1.x) / 8, 40)
                : Math.max(24, Math.abs(p2.y - p1.y) / 2)
            const out = draft.sa === 'bottom' ? 1 : -1
            const into = draft.sb === 'top' ? -1 : 1
            c1 = { x: p1.x, y: p1.y + out * lift }
            c2 = { x: p2.x, y: p2.y + into * lift }
            const base = p2.y + into * 8
            arrow = `${f(p2.x)},${f(p2.y)} ${f(p2.x - 4)},${f(base)} ${f(p2.x + 4)},${f(base)}`
        }
        return {
            key: edgeKey(draft.link),
            link: draft.link,
            d: `M${f(p1.x)},${f(p1.y)} C${f(c1.x)},${f(c1.y)} ${f(c2.x)},${f(c2.y)} ${f(p2.x)},${f(p2.y)}`,
            arrow,
            labelAt: {
                x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8,
                y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8,
            },
        }
    })
}

function f(value: number): string {
    return String(round(value))
}

export function PlatformMap({
    services,
    links,
    onOpen,
}: {
    services: readonly InternalService[]
    links: readonly InternalLink[]
    onOpen: (name: string) => void
}) {
    const lanes = useMemo(() => lanesOf(services), [services])
    const rootRef = useRef<HTMLDivElement>(null)
    const cardRefs = useRef(new Map<string, HTMLButtonElement>())
    const pointerWasSelected = useRef(false)

    const [boxes, setBoxes] = useState<Record<string, Box>>({})
    const [size, setSize] = useState({ w: 0, h: 0 })
    const [selected, setSelected] = useState<string | null>(null)
    const [hover, setHover] = useState<string | null>(null)
    const [hoverEdge, setHoverEdge] = useState<string | null>(null)

    const measure = useCallback(() => {
        const root = rootRef.current
        if (!root) return
        const rootBox = root.getBoundingClientRect()
        const next: Record<string, Box> = {}
        for (const [name, element] of cardRefs.current) {
            const box = element.getBoundingClientRect()
            next[name] = {
                x: box.left - rootBox.left,
                y: box.top - rootBox.top,
                w: box.width,
                h: box.height,
            }
        }
        setBoxes((previous) => (sameBoxes(previous, next) ? previous : next))
        setSize((previous) =>
            previous.w === rootBox.width && previous.h === rootBox.height
                ? previous
                : { w: rootBox.width, h: rootBox.height }
        )
    }, [])

    // After every render (guarded by equality, so it settles), and whenever the box or window resizes.
    useLayoutEffect(() => {
        measure()
    })
    useEffect(() => {
        const root = rootRef.current
        if (!root) return
        const observer = new ResizeObserver(measure)
        observer.observe(root)
        window.addEventListener('resize', measure)
        return () => {
            observer.disconnect()
            window.removeEventListener('resize', measure)
        }
    }, [measure])

    // A selected service that disappears (a refresh) is dropped.
    useEffect(() => {
        if (
            selected !== null &&
            !services.some((service) => service.name === selected)
        )
            // eslint-disable-next-line react-hooks/set-state-in-effect -- a selected service that disappears from a refresh is dropped
            setSelected(null)
    }, [selected, services])

    const narrow = size.w > 0 && size.w < NARROW_BELOW
    const active = hover ?? selected
    const activeService =
        active === null
            ? undefined
            : services.find((service) => service.name === active)

    const connected = useMemo(() => {
        const set = new Set<string>()
        if (active === null) return set
        set.add(active)
        for (const link of links) {
            if (link.from === active) set.add(link.to)
            if (link.to === active) set.add(link.from)
        }
        return set
    }, [active, links])

    const edges = useMemo(() => {
        const drawn =
            narrow && active !== null
                ? links.filter((l) => l.from === active || l.to === active)
                : narrow
                  ? []
                  : links
        return computeEdges(drawn, boxes, narrow)
    }, [links, boxes, narrow, active])

    const firstName = lanes[0]?.services[0]?.name
    const tabbable = selected ?? firstName

    function focusCard(name: string) {
        cardRefs.current.get(name)?.focus()
    }

    /** The nearest card in a direction, by measured position. */
    function neighbour(from: string, key: string): string | undefined {
        const here = boxes[from]
        if (!here) return undefined
        const centre = here.x + here.w / 2
        let best: { name: string; score: number } | undefined
        for (const [name, box] of Object.entries(boxes)) {
            if (name === from) continue
            const dx = box.x + box.w / 2 - centre
            const dy = box.y - here.y
            let score: number | null = null
            if (key === 'ArrowRight' && Math.abs(dy) < 8 && box.x > here.x)
                score = box.x - here.x
            if (key === 'ArrowLeft' && Math.abs(dy) < 8 && box.x < here.x)
                score = here.x - box.x
            if (key === 'ArrowDown' && dy > 8) score = dy * 1000 + Math.abs(dx)
            if (key === 'ArrowUp' && dy < -8) score = -dy * 1000 + Math.abs(dx)
            if (score !== null && (!best || score < best.score))
                best = { name, score }
        }
        return best?.name
    }

    function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, name: string) {
        if (event.key === 'Escape') {
            setSelected(null)
            return
        }
        if (!event.key.startsWith('Arrow')) return
        event.preventDefault()
        const target = neighbour(name, event.key)
        if (target) focusCard(target)
    }

    if (lanes.length === 0) return null

    return (
        <Panel
            title="How the platform connects"
            description="Arrows point to the service being used. Links come from the platform’s deployment definition; the engine does not report connections."
            footer={<Legend />}
        >
            <div
                ref={rootRef}
                className="relative px-4 pr-14 sm:px-6 sm:pr-6"
                onMouseLeave={() => {
                    setHover(null)
                }}
            >
                <svg
                    aria-hidden
                    width={size.w}
                    height={size.h}
                    className="pointer-events-none absolute top-0 left-0 z-0 overflow-visible"
                >
                    {edges.map((edge) => {
                        const touches =
                            active !== null &&
                            (edge.link.from === active ||
                                edge.link.to === active)
                        const hovered = hoverEdge === edge.key
                        const dimmed = active !== null && !touches
                        const dash = KIND_DASH[edge.link.kind]
                        return (
                            <g
                                key={edge.key}
                                className={KIND_TEXT[edge.link.kind]}
                            >
                                <path
                                    d={edge.d}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth={touches || hovered ? 2.5 : 1.5}
                                    strokeLinecap={
                                        edge.link.kind === 'socket'
                                            ? 'round'
                                            : 'butt'
                                    }
                                    strokeDasharray={
                                        dash === '' ? undefined : dash
                                    }
                                    opacity={
                                        dimmed
                                            ? 0.12
                                            : touches || hovered
                                              ? 1
                                              : 0.6
                                    }
                                />
                                <polygon
                                    points={edge.arrow}
                                    fill="currentColor"
                                    opacity={
                                        dimmed
                                            ? 0.12
                                            : touches || hovered
                                              ? 1
                                              : 0.6
                                    }
                                />
                                <path
                                    d={edge.d}
                                    fill="none"
                                    stroke="transparent"
                                    strokeWidth={14}
                                    style={{ pointerEvents: 'stroke' }}
                                    onMouseEnter={() => {
                                        setHoverEdge(edge.key)
                                    }}
                                    onMouseLeave={() => {
                                        setHoverEdge(null)
                                    }}
                                >
                                    <title>{`${edge.link.from} uses ${edge.link.to}: ${edge.link.label} (${KIND_LABEL[edge.link.kind]})`}</title>
                                </path>
                            </g>
                        )
                    })}
                    {edges.map((edge) => {
                        const touches =
                            active !== null &&
                            (edge.link.from === active ||
                                edge.link.to === active)
                        if (!touches && hoverEdge !== edge.key) return null
                        return (
                            <text
                                key={`${edge.key}:label`}
                                x={edge.labelAt.x}
                                y={edge.labelAt.y}
                                textAnchor="middle"
                                dominantBaseline="middle"
                                className="fill-foreground stroke-card text-xs font-medium"
                                style={{
                                    paintOrder: 'stroke',
                                    strokeWidth: 5,
                                    strokeLinejoin: 'round',
                                }}
                            >
                                {`${edge.link.label} · ${KIND_LABEL[edge.link.kind]}`}
                            </text>
                        )
                    })}
                </svg>

                {lanes.map((lane) => (
                    <section
                        key={lane.role}
                        aria-label={lane.label}
                        className="border-border relative z-10 flex flex-col gap-3 border-t py-6 first:border-t-0 sm:flex-row sm:gap-6 sm:py-9"
                    >
                        <div className="sm:w-44 sm:shrink-0">
                            <h3 className="text-base font-semibold">
                                {lane.label}
                            </h3>
                            <p className="text-muted-foreground text-xs">
                                {lane.description}
                            </p>
                        </div>
                        <ul className="flex min-w-0 flex-1 flex-wrap gap-x-5 gap-y-8">
                            {lane.services.map((service) => {
                                const health = healthOf(service)
                                const isSelected = selected === service.name
                                const isLinked =
                                    active !== null &&
                                    connected.has(service.name)
                                const dimmed = active !== null && !isLinked
                                const own = linksOf(service, links)
                                const port = mainPortLabel(service)
                                return (
                                    <li
                                        key={service.name}
                                        className="w-full sm:w-56"
                                    >
                                        <button
                                            type="button"
                                            ref={(element) => {
                                                if (element)
                                                    cardRefs.current.set(
                                                        service.name,
                                                        element
                                                    )
                                                else
                                                    cardRefs.current.delete(
                                                        service.name
                                                    )
                                            }}
                                            tabIndex={
                                                tabbable === service.name
                                                    ? 0
                                                    : -1
                                            }
                                            aria-pressed={isSelected}
                                            aria-label={`${service.name}, ${lane.label}, ${healthWord(service)}, ${replicasLabel(service)} running. Uses ${String(own.out.length)}, used by ${String(own.in.length)}.`}
                                            onFocus={() => {
                                                setSelected(service.name)
                                            }}
                                            onMouseEnter={() => {
                                                setHover(service.name)
                                            }}
                                            onPointerDown={() => {
                                                pointerWasSelected.current =
                                                    selected === service.name
                                            }}
                                            onClick={(event) => {
                                                // Touch: the first tap previews, the second opens. Keyboard and mouse open at once.
                                                const fromPointer =
                                                    event.detail > 0
                                                if (
                                                    narrow &&
                                                    fromPointer &&
                                                    !pointerWasSelected.current
                                                )
                                                    return
                                                onOpen(service.name)
                                            }}
                                            onKeyDown={(event) => {
                                                onKeyDown(event, service.name)
                                            }}
                                            className={cn(
                                                'bg-card flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-opacity',
                                                isSelected
                                                    ? 'border-foreground bg-muted'
                                                    : isLinked
                                                      ? 'border-foreground/50'
                                                      : 'border-border',
                                                dimmed && 'opacity-45'
                                            )}
                                        >
                                            <span className="truncate text-sm font-semibold">
                                                {service.name}
                                            </span>
                                            <StatusMark
                                                tone={HEALTH_TONE[health]}
                                                word={healthWord(service)}
                                            />
                                            <span className="text-muted-foreground text-xs">
                                                {replicasLabel(service)} running
                                                {port === null
                                                    ? ''
                                                    : ` · port ${port}`}
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                ))}
            </div>

            <div
                className="border-border border-t px-4 py-4 sm:px-6"
                aria-live="polite"
            >
                {activeService ? (
                    <Selection
                        service={activeService}
                        links={links}
                        onOpen={onOpen}
                    />
                ) : (
                    <p className="text-muted-foreground text-sm">
                        Point at a service, or move between them with the arrow
                        keys, to see what it uses, what uses it and what would
                        be affected if it went down. Enter opens its details.
                    </p>
                )}
            </div>
        </Panel>
    )
}

function Selection({
    service,
    links,
    onOpen,
}: {
    service: InternalService
    links: readonly InternalLink[]
    onOpen: (name: string) => void
}) {
    const own = linksOf(service, links)
    const affected = blastRadius(service.name, links)
    const health = healthOf(service)
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-base font-semibold">{service.name}</p>
                    <StatusMark
                        tone={HEALTH_TONE[health]}
                        word={healthWord(service)}
                    />
                </div>
                <Button
                    size="sm"
                    onClick={() => {
                        onOpen(service.name)
                    }}
                >
                    Open details
                </Button>
            </div>
            <p className="text-sm">
                <span className="font-medium">
                    {blastSentence(affected.length)}
                </span>
                {affected.length > 0 ? (
                    <span className="text-muted-foreground">
                        {' '}
                        {affected.join(', ')}.
                    </span>
                ) : null}
            </p>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                    <dt className="text-muted-foreground text-xs">Uses</dt>
                    <dd>
                        {own.out.length === 0
                            ? 'Nothing else.'
                            : own.out
                                  .map((link) => `${link.to} (${link.label})`)
                                  .join(', ')}
                    </dd>
                </div>
                <div>
                    <dt className="text-muted-foreground text-xs">Used by</dt>
                    <dd>
                        {own.in.length === 0
                            ? 'Nothing else.'
                            : own.in
                                  .map((link) => `${link.from} (${link.label})`)
                                  .join(', ')}
                    </dd>
                </div>
            </dl>
        </div>
    )
}

function Legend() {
    return (
        <ul
            aria-label="Kinds of link"
            className="flex flex-wrap gap-x-5 gap-y-2 text-xs"
        >
            {KIND_ORDER.map((kind) => {
                const dash = KIND_DASH[kind]
                return (
                    <li
                        key={kind}
                        className={cn(
                            'flex items-center gap-2',
                            KIND_TEXT[kind]
                        )}
                    >
                        <svg
                            aria-hidden
                            width={32}
                            height={8}
                            className="shrink-0"
                        >
                            <line
                                x1={1}
                                y1={4}
                                x2={31}
                                y2={4}
                                stroke="currentColor"
                                strokeWidth={2}
                                strokeLinecap={
                                    kind === 'socket' ? 'round' : 'butt'
                                }
                                strokeDasharray={dash === '' ? undefined : dash}
                            />
                        </svg>
                        <span className="text-foreground">
                            {KIND_LABEL[kind]}
                        </span>
                    </li>
                )
            })}
        </ul>
    )
}
