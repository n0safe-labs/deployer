/**
 * One rule for every analytics card: a metric with no recorded source is not an
 * empty metric. The backend marks those payloads `dataSource: 'unavailable'` and
 * returns no points, which a chart would draw as a flat line at zero. Selecting the
 * state in one pure place keeps every card saying "History not recorded yet"
 * instead of inventing a trend.
 */
export type AnalyticsCardState =
    'loading' | 'error' | 'not-recorded' | 'empty' | 'data'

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
