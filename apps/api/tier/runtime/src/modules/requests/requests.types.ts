import type {
    RequestsRange,
    RequestsStatusClass,
} from '@deployer/runtime-contracts/modules/requests'

import type { RequestCapture } from './requests.capture'

export type { RequestsRange, RequestsStatusClass }

/** A rolling window, not an archive: older rows are deleted by the collector. */
export const REQUEST_EVENT_RETENTION_DAYS = 7
/** Hard row cap. Aggregates read at most this many matching rows and say when full. */
export const REQUEST_EVENT_MAX_ROWS = 20_000
/** How often the collector reads the ingress log. */
export const REQUEST_EVENT_COLLECT_INTERVAL_MS = 10_000
/** First run backfill, overridden by the newest persisted event when one exists. */
export const REQUEST_EVENT_INITIAL_LOOKBACK_MS = 15 * 60 * 1000
/** Docker `tail` on the first read and on later incremental reads. */
export const REQUEST_EVENT_FIRST_TAIL = 5_000
export const REQUEST_EVENT_TAIL = 2_000
/** The event table page is bounded independently of the aggregate sample. */
export const REQUEST_EVENT_MAX_PAGE_SIZE = 200
/** A read query may never span more than this. */
export const REQUEST_EVENT_MAX_RANGE_MS = 24 * 60 * 60 * 1000

export const REQUESTS_RANGE_MS: Readonly<Record<RequestsRange, number>> = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
}

/** ~60–96 points per chart, whatever the selected window. */
export const REQUESTS_BUCKET_MS: Readonly<Record<RequestsRange, number>> = {
    '15m': 60 * 1000,
    '1h': 60 * 1000,
    '6h': 5 * 60 * 1000,
    '24h': 15 * 60 * 1000,
}

export const REQUESTS_STATUS_CLASSES: readonly RequestsStatusClass[] = [
    '1xx',
    '2xx',
    '3xx',
    '4xx',
    '5xx',
]

export type RequestsWindow = {
    from: Date
    to: Date
    bucketMs: number
}

export function requestsWindow(
    range: RequestsRange,
    now: Date
): RequestsWindow {
    const span = Math.min(REQUESTS_RANGE_MS[range], REQUEST_EVENT_MAX_RANGE_MS)
    return {
        from: new Date(now.getTime() - span),
        to: now,
        bucketMs: REQUESTS_BUCKET_MS[range],
    }
}

export function statusClassOf(status: number): RequestsStatusClass {
    if (status >= 500) return '5xx'
    if (status >= 400) return '4xx'
    if (status >= 300) return '3xx'
    if (status >= 200) return '2xx'
    return '1xx'
}

/** The parser's output, before a row id exists. */
export type ParsedRequestEvent = {
    occurredAt: Date
    fingerprint: string
    method: string
    host: string
    path: string
    status: number
    statusClass: RequestsStatusClass
    durationMs: number | null
    bytes: number | null
    clientAddress: string | null
    userAgent: string | null
    router: string | null
    service: string | null
    entryPoint: string | null
    requestId: string | null
    /** Redacted and bounded; null when the access log emitted no capture fields. */
    capture: RequestCapture | null
}

/** What the repository returns; `occurredAt` is a real Date, not an ISO string. */
export type RequestEventRecord = Omit<ParsedRequestEvent, 'fingerprint'> & {
    id: string
    /** True when a capture row exists; the list only needs this flag. */
    captured: boolean
}

/** A stored capture, as the detail drawer reads it. */
export type RequestCaptureRecord = {
    eventId: string
    requestHeaders: Record<string, string> | null
    responseHeaders: Record<string, string> | null
    requestBody: string | null
    responseBody: string | null
    truncated: boolean
    capturedAt: Date
}

export type RequestEventFilters = {
    from: Date
    to: Date
    host?: string
    path?: string
    method?: string
    status?: number
    statusClass?: RequestsStatusClass
    service?: string
    router?: string
    /** Keyset paging: only events older than this instant (and id, when set). */
    before?: Date
    beforeId?: string
}

/** The live tail's cursor: every matching event at or after this instant. */
export type RequestStreamCursor = {
    readonly since: Date
}
