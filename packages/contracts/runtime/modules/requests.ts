import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Traefik access-log analytics — the Requests page's source of truth.
 *
 * The runtime reads the REAL ingress container's JSON access log from its Docker
 * stdout, persists a bounded recent window, and computes the aggregates. The
 * contract never carries a raw query string (the parser removes it) and the
 * result set is bounded: a 24-hour window at most, 200 table rows at most.
 *
 * ── WHAT THE SOURCE MEANS ──────────────────────────────────────────────────
 * `source.configured` is false when the ingress is not started with JSON access
 * logs. That is a real deployment prerequisite, not an empty database: the screen
 * must say so instead of charting zero requests. `source.reason` carries the
 * operator-facing sentence for that state.
 */

export const requestsRangeSchema = z.enum(['15m', '1h', '6h', '24h'])
export type RequestsRange = z.output<typeof requestsRangeSchema>

export const requestsStatusClassSchema = z.enum([
    '1xx',
    '2xx',
    '3xx',
    '4xx',
    '5xx',
])
export type RequestsStatusClass = z.output<typeof requestsStatusClassSchema>

export const requestsMethodSchema = z.enum([
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
])
export type RequestsMethod = z.output<typeof requestsMethodSchema>

export const requestsEventSchema = z.object({
    id: z.uuid(),
    occurredAt: z.string(),
    method: z.string(),
    host: z.string(),
    /** Pathname only. Query strings and fragments never reach this field. */
    path: z.string(),
    status: z.number().int(),
    statusClass: requestsStatusClassSchema,
    durationMs: z.number().int().nonnegative().nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    /** Client host only; the ephemeral source port is dropped. */
    clientAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    router: z.string().nullable(),
    service: z.string().nullable(),
    entryPoint: z.string().nullable(),
    requestId: z.string().nullable(),
    /**
     * True when a bounded, redacted request/response capture was stored for this
     * event. The capture itself is fetched by `requests.detail`, never in the list.
     */
    captured: z.boolean(),
})
export type RequestsEvent = z.output<typeof requestsEventSchema>

export const requestsBucketSchema = z.object({
    bucketStart: z.string(),
    requests: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    p95DurationMs: z.number().int().nonnegative().nullable(),
})
export type RequestsBucket = z.output<typeof requestsBucketSchema>

export const requestsCountSchema = z.object({
    value: z.string(),
    count: z.number().int().nonnegative(),
})
export type RequestsCount = z.output<typeof requestsCountSchema>

export const requestsStatusClassCountSchema = z.object({
    statusClass: requestsStatusClassSchema,
    count: z.number().int().nonnegative(),
    /** Share of all requests in the window; 0 when there are none. */
    rate: z.number().nonnegative(),
})
export type RequestsStatusClassCount = z.output<
    typeof requestsStatusClassCountSchema
>

export const requestsSummarySchema = z.object({
    total: z.number().int().nonnegative(),
    /** Replies at or above 500. 4xx is reported separately, never folded in. */
    errors: z.number().int().nonnegative(),
    errorRate: z.number().nonnegative(),
    /** Null when no event in the window reported a size. */
    bytes: z.number().int().nonnegative().nullable(),
    p50DurationMs: z.number().int().nonnegative().nullable(),
    p95DurationMs: z.number().int().nonnegative().nullable(),
    firstAt: z.string().nullable(),
    lastAt: z.string().nullable(),
    statusClasses: z.array(requestsStatusClassCountSchema),
    timeline: z.array(requestsBucketSchema),
    topHosts: z.array(requestsCountSchema),
    topPaths: z.array(requestsCountSchema),
    topRouters: z.array(requestsCountSchema),
})
export type RequestsSummary = z.output<typeof requestsSummarySchema>

export const requestsSourceSchema = z.object({
    /** True only when the ingress runs with JSON access logs on stdout. */
    configured: z.boolean(),
    /** The ingress container's name, never a raw container or service id. */
    ingress: z.string().nullable(),
    /**
     * True when the platform started the ingress from its own spec (the
     * `deployer.platform.role=ingress` label). Such an ingress without access
     * logs is an older spec to reconcile, not a manual prerequisite.
     */
    platformManaged: z.boolean(),
    accessLogEnabled: z.boolean(),
    format: z.enum(['json', 'common']).nullable(),
    /** Why the source is not usable, or null when it is. */
    reason: z.string().nullable(),
    retentionDays: z.number().int().positive(),
    maxRows: z.number().int().positive(),
    /** Newest persisted event, even when the log is currently not configured. */
    lastEventAt: z.string().nullable(),
})
export type RequestsSource = z.output<typeof requestsSourceSchema>

export const requestsAppliedFiltersSchema = z.object({
    host: z.string().nullable(),
    path: z.string().nullable(),
    method: z.string().nullable(),
    status: z.number().int().nullable(),
    statusClass: requestsStatusClassSchema.nullable(),
    service: z.string().nullable(),
    router: z.string().nullable(),
    limit: z.number().int().positive(),
})
export type RequestsAppliedFilters = z.output<
    typeof requestsAppliedFiltersSchema
>

export const requestsQuerySchema = z.object({
    /** Bounded to 24h: the console is a recent-requests view, not an archive. */
    range: requestsRangeSchema.default('1h'),
    /** Exact host, case-insensitive. */
    host: z.string().trim().min(1).max(255).optional(),
    /** Case-insensitive substring of the path (literal text, no regex). */
    path: z.string().trim().min(1).max(512).optional(),
    method: requestsMethodSchema.optional(),
    /** Exact downstream status, e.g. 404. */
    status: z.int().min(100).max(599).optional(),
    statusClass: requestsStatusClassSchema.optional(),
    /** Traefik service name, e.g. `api@docker`. Null until one is derivable. */
    service: z.string().trim().min(1).max(200).optional(),
    router: z.string().trim().min(1).max(200).optional(),
    /**
     * Paging cursor: return events strictly older than this instant. Send the
     * `nextCursor.before` of the last page, with `beforeId` from the same
     * cursor, so rows sharing one instant cannot be skipped.
     */
    before: z.coerce.date().optional(),
    /** Tie-break within `before`: only ids ordered below this one are returned. */
    beforeId: z.uuid().optional(),
    limit: z.int().min(1).max(200).default(100),
})
export type RequestsQuery = z.output<typeof requestsQuerySchema>

/**
 * The live tail's filters. `since` is the reconnect cursor: a client that lost the
 * stream asks again from the newest event it received instead of replaying the
 * whole window. Absent, the runtime starts at "now".
 */
export const requestsStreamQuerySchema = z.object({
    host: z.string().trim().min(1).max(255).optional(),
    path: z.string().trim().min(1).max(512).optional(),
    method: requestsMethodSchema.optional(),
    status: z.int().min(100).max(599).optional(),
    statusClass: requestsStatusClassSchema.optional(),
    service: z.string().trim().min(1).max(200).optional(),
    router: z.string().trim().min(1).max(200).optional(),
    since: z.coerce.date().optional(),
})
export type RequestsStreamQuery = z.output<typeof requestsStreamQuerySchema>

/**
 * One event's captured headers and bodies. Null fields mean the ingress did not
 * emit that part, not that it was empty. Everything was redacted and capped
 * before it was written.
 */
export const requestsCaptureSchema = z.object({
    eventId: z.uuid(),
    requestHeaders: z.record(z.string(), z.string()).nullable(),
    responseHeaders: z.record(z.string(), z.string()).nullable(),
    requestBody: z.string().nullable(),
    responseBody: z.string().nullable(),
    /** True when any value hit the size cap and was cut. */
    truncated: z.boolean(),
    capturedAt: z.string(),
})
export type RequestsCapture = z.output<typeof requestsCaptureSchema>

export const requestsDetailSchema = z.object({
    event: requestsEventSchema,
    capture: requestsCaptureSchema.nullable(),
})
export type RequestsDetail = z.output<typeof requestsDetailSchema>

export const requestsDetailQuerySchema = z.object({
    id: z.uuid(),
})

/** Keyset paging cursor: the instant and id of the oldest event on a page. */
export const requestsPageCursorSchema = z.object({
    /** `occurredAt` of the page's oldest event, ISO-8601. */
    before: z.string(),
    /** Id of that event; the tie-break for several events at the same instant. */
    beforeId: z.uuid(),
})
export type RequestsPageCursor = z.output<typeof requestsPageCursorSchema>

export const requestsReadOutputSchema = z.object({
    range: requestsRangeSchema,
    applied: requestsAppliedFiltersSchema,
    events: z.array(requestsEventSchema),
    summary: requestsSummarySchema,
    source: requestsSourceSchema,
    /**
     * The next (older) page's cursor, or null when this page reached the start
     * of the retained window. Events one page older are strictly below it.
     */
    nextCursor: requestsPageCursorSchema.nullable(),
    /** True when at least one older matching event exists beyond this page. */
    hasMore: z.boolean(),
    /**
     * True when the bounded aggregate sample was full: the figures cover the
     * newest `maxRows` matching requests, not every request in the window.
     */
    truncated: z.boolean(),
    generatedAt: z.string(),
})
export type RequestsReadOutput = z.output<typeof requestsReadOutputSchema>

const requestsOps = standard.zod(requestsReadOutputSchema, 'requests')

export const requestsGetContract = requestsOps
    .list()
    .path('/requests')
    .input((builder) => builder.query(requestsQuerySchema))
    .output(requestsReadOutputSchema)
    .errors((error) => [...standardDomainErrorContracts(error)])
    .build()

/**
 * The live tail. It emits rows the store accepted after the client's cursor, so a
 * reconnect with `since` resumes rather than replays. Filters are the same ones
 * the table uses; the event `id` is the SSE event id.
 */
const requestsStreamOps = standard.zod(requestsEventSchema, 'requestsStream')

export const requestsStreamContract = requestsStreamOps
    .list()
    .path('/requests/stream')
    .input((builder) => builder.query(requestsStreamQuerySchema))
    .output((builder) => builder.observable(requestsEventSchema))
    .errors((error) => [...standardDomainErrorContracts(error)])
    .build()

const requestsDetailOps = standard.zod(requestsDetailSchema, 'requestsDetail')

export const requestsDetailContract = requestsDetailOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((builder) =>
        builder.params((p) => p`/requests/${p('id', z.uuid())}`)
    )
    .output(requestsDetailSchema)
    .errors((error) => [...standardDomainErrorContracts(error)])
    .build()

export const requestsContract = oc.router({
    get: requestsGetContract,
    stream: requestsStreamContract,
    detail: requestsDetailContract,
})
