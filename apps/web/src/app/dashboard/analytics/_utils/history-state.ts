/**
 * One rule for every analytics card: a metric with no recorded source is not an
 * empty metric. The backend marks those payloads `dataSource: 'unavailable'` and
 * returns no points, which a chart would draw as a flat line at zero. Selecting the
 * state in one pure place keeps every card saying "History not recorded yet"
 * instead of inventing a trend.
 */
export type AnalyticsCardState =
    'loading' | 'error' | 'not-recorded' | 'empty' | 'data'

/**
 * A live (`…Stream`) query never resolves: its `queryFn` stays pending while the
 * SSE subscription pushes values into the cache. `isPending` is therefore true
 * forever, and treating it as "loading" leaves the card on a skeleton after the
 * first value arrives. The first value is the only thing that ends loading.
 */
export function isFirstLoad(query: {
    data: unknown
    isError: boolean
}): boolean {
    return query.data === undefined && !query.isError
}

export interface LiveQueryState {
    data: unknown
    isError: boolean
    fetchStatus: 'idle' | 'fetching' | 'paused'
    dataUpdatedAt: number
}

/**
 * The visible connection state of a live query.
 *
 * `fetchStatus` alone is not enough: a dropped SSE connection can leave TanStack
 * with cached data and no fetch in flight, and a reconnecting query can sit
 * `fetching` with old data. A value that has not been refreshed inside the card's
 * window is reported as disconnected, so the screen stops claiming to be live.
 */
export function selectStreamStatus(
    query: LiveQueryState,
    { now, staleAfterMs }: { now: number; staleAfterMs: number }
): 'connecting' | 'connected' | 'disconnected' | 'error' {
    if (query.isError) return 'error'
    if (query.data === undefined)
        return query.fetchStatus === 'fetching' ? 'connecting' : 'disconnected'
    if (query.fetchStatus === 'fetching') return 'connected'
    if (now > 0 && query.dataUpdatedAt > 0)
        return now - query.dataUpdatedAt <= staleAfterMs
            ? 'connected'
            : 'disconnected'
    return 'disconnected'
}

export interface AnalyticsCardInput {
    loading: boolean
    error: boolean
    /** The payload's `dataSource`; `undefined` until the first response arrives. */
    dataSource: string | undefined
    /** Whether the payload carries at least one record. */
    hasData: boolean
}

export function selectAnalyticsCardState({
    loading,
    error,
    dataSource,
    hasData,
}: AnalyticsCardInput): AnalyticsCardState {
    if (loading) return 'loading'
    if (error) return 'error'
    if (dataSource === undefined || dataSource === 'unavailable')
        return 'not-recorded'
    return hasData ? 'data' : 'empty'
}

export const HISTORY_NOT_RECORDED_TITLE = 'History not recorded yet'

export interface NotRecordedCopy {
    title: typeof HISTORY_NOT_RECORDED_TITLE
    body: string
}

/** `willAppear` completes the sentence "Once it is recorded, …". */
export function notRecordedCopy(willAppear: string): NotRecordedCopy {
    return {
        title: HISTORY_NOT_RECORDED_TITLE,
        body: `Nothing behind this metric is recorded yet. Once it is, ${willAppear}`,
    }
}
