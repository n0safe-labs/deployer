/**
 * Bounded mount window for fixed-array access reads whose contracts have no server paging.
 * The complete array remains the source of truth for totals; only the first `limit` rows mount.
 */

export const LIST_WINDOW_SIZE = 100

export interface ListWindow<T> {
    /** Rows mounted in the table for the current limit. */
    rows: T[]
    total: number
    shown: number
    hidden: number
    hasMore: boolean
    limit: number
    nextLimit: number
}

export function listWindow<T>(
    rows: readonly T[],
    limit: number = LIST_WINDOW_SIZE
): ListWindow<T> {
    const total = rows.length
    const safeLimit = Number.isFinite(limit)
        ? Math.max(1, Math.floor(limit))
        : LIST_WINDOW_SIZE
    const shown = Math.min(total, safeLimit)
    return {
        rows: rows.slice(0, shown),
        total,
        shown,
        hidden: total - shown,
        hasMore: shown < total,
        limit: safeLimit,
        nextLimit: Math.min(total, safeLimit + LIST_WINDOW_SIZE),
    }
}
