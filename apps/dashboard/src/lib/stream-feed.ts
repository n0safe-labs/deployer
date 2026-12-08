/**
 * Client-side reduction of an SSE/observable feed.
 *
 * A live stream re-delivers the newest window when it reconnects (the server keeps no
 * cursor for these feeds), so the accumulated view must de-duplicate by id and keep a
 * bounded window. That is rendering state, not transport state: the observable owns the
 * connection, TanStack owns the cache, and this pure function owns what the screen shows.
 */

export interface StreamRecord {
    id: string
}

export type FeedOrder = 'oldest-first' | 'newest-first'

export interface MergeStreamOptions<T> {
    /** How many rows this screen keeps, newest first or oldest first. */
    limit: number
    /** Where the row sits in time; ISO strings compare lexicographically. */
    at: (item: T) => string
    order: FeedOrder
}

/**
 * De-duplicate by id, newest event winning, then order and cap.
 *
 * `order` describes the output, never the input: the canonical sort is ascending by
 * `at`, so the newest `limit` rows are the ones kept. A cap applies to the window and
 * therefore never drops a fresh row in favour of an old one.
 */
export function mergeStreamItems<T extends StreamRecord>(
    previous: readonly T[],
    incoming: readonly T[],
    options: MergeStreamOptions<T>
): T[] {
    const byId = new Map<string, T>()
    for (const item of previous) byId.set(item.id, item)
    // A re-delivered row is the same id with a fresher body, so incoming wins.
    for (const item of incoming) byId.set(item.id, item)

    const ascending = [...byId.values()].sort((left, right) => {
        const byTime = options.at(left).localeCompare(options.at(right))
        return byTime === 0 ? left.id.localeCompare(right.id) : byTime
    })
    const newest = ascending.slice(-Math.max(1, options.limit))

    return options.order === 'newest-first' ? newest.reverse() : newest
}
