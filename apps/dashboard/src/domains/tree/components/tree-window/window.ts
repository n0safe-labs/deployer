/**
 * Pure row window for a large flat tree list. The tree stays a semantic `role="tree"`
 * with stable `aria-posinset`/`aria-setsize`; only the visible slice mounts. Fixed row
 * height (44 px) matches the row's `h-11` class so spacers and scroll positions agree.
 */

export const TREE_VIRTUALIZE_ABOVE = 100
export const TREE_ROW_HEIGHT = 44
export const TREE_OVERSCAN = 8
export const TREE_VIEWPORT_HEIGHT = 560

export interface TreeRowWindow {
    /** First rendered row index, inclusive. */
    start: number
    /** Last rendered row index, exclusive. */
    end: number
    /** Pixels reserved above the rendered slice. */
    top: number
    /** Pixels reserved below the rendered slice. */
    bottom: number
    /** Full scroll height of the list. */
    totalHeight: number
}

export function treeRowWindow(input: {
    count: number
    scrollTop: number
    viewportHeight: number
    rowHeight?: number
    overscan?: number
}): TreeRowWindow {
    const count = Math.max(0, Math.floor(input.count))
    const rowHeight = Math.max(
        1,
        Math.floor(input.rowHeight ?? TREE_ROW_HEIGHT)
    )
    const overscan = Math.max(0, Math.floor(input.overscan ?? TREE_OVERSCAN))
    const totalHeight = count * rowHeight
    if (count === 0) {
        return { start: 0, end: 0, top: 0, bottom: 0, totalHeight: 0 }
    }
    const viewport = Math.max(0, input.viewportHeight)
    const maxScroll = Math.max(0, totalHeight - viewport)
    const scrollTop = Math.min(Math.max(0, input.scrollTop), maxScroll)
    const firstVisible = Math.min(count - 1, Math.floor(scrollTop / rowHeight))
    const visibleCount = Math.max(1, Math.ceil(viewport / rowHeight))
    const start = Math.max(0, firstVisible - overscan)
    const end = Math.min(count, firstVisible + visibleCount + overscan)
    return {
        start,
        end,
        top: start * rowHeight,
        bottom: Math.max(0, totalHeight - end * rowHeight),
        totalHeight,
    }
}

/** Minimal scrollTop that brings one keyboard-focused row into the viewport. */
export function scrollTopForRow(input: {
    index: number
    count: number
    viewportHeight: number
    currentScrollTop: number
    rowHeight?: number
}): number {
    const count = Math.max(0, Math.floor(input.count))
    if (count === 0) return 0
    const rowHeight = Math.max(
        1,
        Math.floor(input.rowHeight ?? TREE_ROW_HEIGHT)
    )
    const viewport = Math.max(0, input.viewportHeight)
    const maxScroll = Math.max(0, count * rowHeight - viewport)
    const index = Math.min(Math.max(0, Math.floor(input.index)), count - 1)
    const current = Math.min(Math.max(0, input.currentScrollTop), maxScroll)
    const top = index * rowHeight
    const bottom = top + rowHeight
    if (top < current) return Math.min(top, maxScroll)
    if (bottom > current + viewport)
        return Math.min(Math.max(0, bottom - viewport), maxScroll)
    return current
}
