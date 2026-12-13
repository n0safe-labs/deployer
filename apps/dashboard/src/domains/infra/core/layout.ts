import type { VisibleGraph, VisibleNode } from './expand'
import type { InfraKind } from '../types'

/**
 * A compound layout: an opened container is a box that holds its children, a closed node is a
 * card. Boxes nest as deep as the view is opened. No physics, no iteration: the same graph and
 * expansion always lay out the same way, which keeps a screen stable while you click around.
 *
 * Inside a box the children are ordered by what they ARE (domains and routers on top where
 * requests arrive, services in the middle, data at the bottom) and packed in shelves of roughly
 * the golden ratio.
 */

export interface Rect {
    x: number
    y: number
    w: number
    h: number
}

export interface LayoutOptions {
    cardWidth: number
    cardHeight: number
    gap: number
    padding: number
    headerHeight: number
}

export const DEFAULT_LAYOUT: LayoutOptions = {
    cardWidth: 184,
    cardHeight: 64,
    gap: 12,
    padding: 14,
    headerHeight: 34,
}

/** Lower first. Where something sits in a box says what role it plays. */
export const KIND_RANK: Record<InfraKind, number> = {
    organization: 0,
    provider: 1,
    external: 2,
    group: 3,
    project: 3,
    network: 4,
    environment: 5,
    instance: 5.5,
    domain: 6,
    router: 7,
    lb: 8,
    service: 9,
    worker: 10,
    job: 11,
    tool: 12,
    database: 13,
    platform: 14,
    preview: 15,
    component: 9.5,
}

export interface LayoutResult {
    rects: Map<string, Rect>
    width: number
    height: number
}

interface Measured {
    node: VisibleNode
    w: number
    h: number
    kids: { measured: Measured; x: number; y: number }[]
}

function measure(node: VisibleNode, options: LayoutOptions): Measured {
    if (!node.expanded || node.children.length === 0) {
        return { node, w: options.cardWidth, h: options.cardHeight, kids: [] }
    }
    const ordered = [...node.children].sort(
        (a, b) =>
            KIND_RANK[a.node.kind] - KIND_RANK[b.node.kind] ||
            a.node.label.localeCompare(b.node.label)
    )
    const measured = ordered.map((child) => measure(child, options))
    const area = measured.reduce(
        (total, child) =>
            total + (child.w + options.gap) * (child.h + options.gap),
        0
    )
    const widest = Math.max(...measured.map((child) => child.w))
    // Aim for a box about 1.6 times wider than tall, never narrower than one child.
    const target = Math.max(widest, Math.sqrt(area * 1.6))

    const rows: Measured[][] = []
    let row: Measured[] = []
    let rowWidth = 0
    for (const child of measured) {
        const next =
            row.length === 0 ? child.w : rowWidth + options.gap + child.w
        if (row.length > 0 && next > target) {
            rows.push(row)
            row = [child]
            rowWidth = child.w
        } else {
            row.push(child)
            rowWidth = next
        }
    }
    if (row.length > 0) rows.push(row)

    const kids: Measured['kids'] = []
    let y = options.headerHeight + options.padding
    let maxWidth = 0
    for (const items of rows) {
        let x = options.padding
        const height = Math.max(...items.map((item) => item.h))
        for (const item of items) {
            kids.push({ measured: item, x, y })
            x += item.w + options.gap
        }
        maxWidth = Math.max(maxWidth, x - options.gap)
        y += height + options.gap
    }
    return {
        node,
        w: Math.max(options.cardWidth, maxWidth + options.padding),
        h: y - options.gap + options.padding,
        kids,
    }
}

function place(
    measured: Measured,
    x: number,
    y: number,
    rects: Map<string, Rect>
): void {
    rects.set(measured.node.node.id, { x, y, w: measured.w, h: measured.h })
    for (const kid of measured.kids)
        place(kid.measured, x + kid.x, y + kid.y, rects)
}

export function layoutCompound(
    graph: VisibleGraph,
    options: LayoutOptions = DEFAULT_LAYOUT
): LayoutResult {
    const rects = new Map<string, Rect>()
    const roots = [...graph.roots].sort(
        (a, b) =>
            KIND_RANK[a.node.kind] - KIND_RANK[b.node.kind] ||
            a.node.label.localeCompare(b.node.label)
    )
    let x = 0
    let height = 0
    // Roots are laid side by side only when there is more than one (the organization is normally alone).
    for (const root of roots) {
        const measured = measure(root, options)
        place(measured, x, 0, rects)
        x += measured.w + options.gap * 2
        height = Math.max(height, measured.h)
    }
    return { rects, width: Math.max(0, x - options.gap * 2), height }
}

export function centerOf(rect: Rect): { x: number; y: number } {
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

/**
 * Where a line between two boxes leaves and enters: the point on each rectangle's border facing
 * the other, so lines meet cards instead of passing through their middles.
 */
export function anchors(
    from: Rect,
    to: Rect
): { a: { x: number; y: number }; b: { x: number; y: number } } {
    const c1 = centerOf(from)
    const c2 = centerOf(to)
    return { a: clip(from, c1, c2), b: clip(to, c2, c1) }
}

function clip(
    rect: Rect,
    inside: { x: number; y: number },
    toward: { x: number; y: number }
): { x: number; y: number } {
    const dx = toward.x - inside.x
    const dy = toward.y - inside.y
    if (dx === 0 && dy === 0) return inside
    const scaleX = dx === 0 ? Infinity : rect.w / 2 / Math.abs(dx)
    const scaleY = dy === 0 ? Infinity : rect.h / 2 / Math.abs(dy)
    const scale = Math.min(scaleX, scaleY)
    return { x: inside.x + dx * scale, y: inside.y + dy * scale }
}

/** A gentle curve between two points, as an SVG path. */
export function curve(
    a: { x: number; y: number },
    b: { x: number; y: number }
): string {
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2
    const bend = Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) / 4)
    const nx = -(b.y - a.y)
    const ny = b.x - a.x
    const length = Math.hypot(nx, ny) || 1
    const cx = mx + (nx / length) * bend * 0.35
    const cy = my + (ny / length) * bend * 0.35
    return `M${String(a.x)},${String(a.y)} Q${String(cx)},${String(cy)} ${String(b.x)},${String(b.y)}`
}
