import { formatNumber } from '../../lib/format/format'

export interface PageRange {
    /** 1-based index of the first row on this page; 0 when there are none. */
    from: number
    /** 1-based index of the last row on this page. */
    to: number
    total: number | undefined
    hasPrev: boolean
    hasNext: boolean
    prevOffset: number
    nextOffset: number
}

/**
 * Offset/limit paging maths. `total` may be unknown (`undefined`): then `count` (rows actually
 * returned) decides whether there can be a next page (a full page means maybe, a short page
 * means no).
 */
export function pageRange(input: {
    offset: number
    limit: number
    total?: number | undefined
    count?: number | undefined
}): PageRange {
    const limit = Math.max(1, Math.floor(input.limit))
    const offset = Math.max(0, Math.floor(input.offset))
    const { total, count } = input

    const empty = total === 0 || (total === undefined && count === 0)
    const from = empty ? 0 : offset + 1
    const to = empty
        ? 0
        : total !== undefined
          ? Math.min(offset + limit, total)
          : offset + (count ?? limit)
    const hasNext =
        total !== undefined
            ? offset + limit < total
            : count === undefined || count >= limit

    return {
        from,
        to,
        total,
        hasPrev: offset > 0,
        hasNext,
        prevOffset: Math.max(0, offset - limit),
        nextOffset: offset + limit,
    }
}

/** "21–40 of 133", "1–20" when the total is unknown, "No results" when there are none. */
export function rangeLabel(range: PageRange): string {
    if (range.to === 0) return 'No results'
    const span = `${formatNumber(range.from)}–${formatNumber(range.to)}`
    return range.total === undefined
        ? span
        : `${span} of ${formatNumber(range.total)}`
}

/** Pull an out-of-range offset back to the last page (the list shrank under you). */
export function clampOffset(
    offset: number,
    limit: number,
    total: number | undefined
): number {
    const size = Math.max(1, Math.floor(limit))
    const safe = Math.max(0, Math.floor(offset))
    if (total === undefined || total <= 0) return total === 0 ? 0 : safe
    if (safe < total) return safe
    return Math.floor((total - 1) / size) * size
}
