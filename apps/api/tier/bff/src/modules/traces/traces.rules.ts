import type {
    TracesDetail,
    TracesSearchQuery,
    TracesSpan,
    TracesSpanKind,
    TracesSpanStatus,
    TracesStoreStatus,
    TracesSummary,
    TracesTimeWindow,
} from '@deployer/bff-contracts/modules/traces/traces'

export const TRACES_STORE_NAME = 'persisted_otlp' as const
export const DEFAULT_TRACE_WINDOW_MS = 60 * 60 * 1000
export const MAX_TRACE_ERROR_CHARS = 300

const WINDOW_MS: Readonly<Record<TracesTimeWindow, number>> = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
}

export type TraceSearchFilters = {
    readonly service: string | null
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly status: TracesSpanStatus | null
    readonly attributeKey: string | null
    readonly attributeValue: string | null
    readonly traceId: string | null
    readonly from: Date
    readonly to: Date
    readonly limit: number
}

export type StoredTraceSpan = {
    readonly traceId: string
    readonly spanId: string
    readonly parentSpanId: string | null
    readonly name: string
    readonly serviceName: string
    readonly kind: TracesSpanKind
    readonly status: TracesSpanStatus
    readonly startedAt: Date
    readonly endedAt: Date
    readonly attributes: Readonly<Record<string, string>>
    readonly resourceAttributes: Readonly<Record<string, string>>
}

export function truncateTraceError(value: string): string {
    if (value.length <= MAX_TRACE_ERROR_CHARS) return value
    return `${value.slice(0, MAX_TRACE_ERROR_CHARS - 1)}…`
}

function isCallable(value: unknown): value is (this: unknown) => unknown {
    return typeof value === 'function'
}

export function errorMessageOf(error: unknown): string {
    if (error !== null && typeof error === 'object') {
        const publicMessage: unknown = Reflect.get(error, 'publicMessage')
        if (isCallable(publicMessage)) {
            try {
                return String(publicMessage.call(error))
            } catch {
                /* fall through to message */
            }
        }
    }
    if (error instanceof Error) return error.message
    return String(error)
}

export function storeStatus(
    available: boolean,
    error: string | null,
    checkedAt: Date
): TracesStoreStatus {
    return {
        store: TRACES_STORE_NAME,
        available,
        error:
            error === null
                ? null
                : truncateTraceError(
                      error.length === 0 ? 'unavailable' : error
                  ),
        checkedAt: checkedAt.toISOString(),
    }
}

export function buildTraceSearchFilters(
    query: TracesSearchQuery,
    now: Date
): TraceSearchFilters {
    const windowMs =
        query.window === null
            ? DEFAULT_TRACE_WINDOW_MS
            : WINDOW_MS[query.window]
    const to = query.to === null ? now : new Date(Date.parse(query.to))
    const safeTo = Number.isNaN(to.getTime()) ? now : to
    const from =
        query.from === null
            ? new Date(safeTo.getTime() - windowMs)
            : new Date(Date.parse(query.from))
    const safeFrom = Number.isNaN(from.getTime())
        ? new Date(safeTo.getTime() - windowMs)
        : from
    return {
        service: query.service,
        serviceId: query.serviceId,
        projectId: query.projectId,
        status: query.status,
        attributeKey: query.attributeKey,
        attributeValue: query.attributeValue,
        traceId:
            query.traceId === null ? null : query.traceId.trim().toLowerCase(),
        from: safeFrom,
        to: safeTo,
        limit: Math.min(200, Math.max(1, Math.trunc(query.limit))),
    }
}

export function normalizeTraceId(value: string): string | null {
    const normalized = value.trim().toLowerCase()
    return /^[0-9a-f]{32}$/.test(normalized) ? normalized : null
}

export function mergeSpanAttributes(
    resourceAttributes: Readonly<Record<string, string>>,
    attributes: Readonly<Record<string, string>>
): Record<string, string> {
    return { ...resourceAttributes, ...attributes }
}

export function toTracesSpan(span: StoredTraceSpan): TracesSpan {
    return {
        traceId: span.traceId,
        spanId: span.spanId,
        parentSpanId: span.parentSpanId,
        name: span.name,
        serviceName: span.serviceName,
        kind: span.kind,
        startedAt: span.startedAt.toISOString(),
        durationMs: Math.max(
            0,
            span.endedAt.getTime() - span.startedAt.getTime()
        ),
        status: span.status,
        attributes: mergeSpanAttributes(
            span.resourceAttributes,
            span.attributes
        ),
    }
}

function sortStoredSpans(spans: readonly StoredTraceSpan[]): StoredTraceSpan[] {
    return [...spans].sort(
        (left, right) =>
            left.startedAt.getTime() - right.startedAt.getTime() ||
            left.spanId.localeCompare(right.spanId)
    )
}

/** Root is the earliest parent-less span; if none is parent-less, the earliest span. */
function rootSpanOf(
    sorted: readonly StoredTraceSpan[]
): StoredTraceSpan | undefined {
    return sorted.find((span) => span.parentSpanId === null) ?? sorted[0]
}

export function summarizeStoredTrace(
    traceId: string,
    spans: readonly StoredTraceSpan[]
): TracesSummary {
    const sorted = sortStoredSpans(spans)
    const root = rootSpanOf(sorted)
    const start = sorted[0]?.startedAt ?? new Date(0)
    const end = sorted.reduce(
        (latest, span) =>
            span.endedAt.getTime() > latest.getTime() ? span.endedAt : latest,
        start
    )
    return {
        traceId: traceId.toLowerCase(),
        rootName: root?.name ?? '',
        rootServiceName: root?.serviceName ?? '',
        startedAt: start.toISOString(),
        durationMs: Math.max(0, end.getTime() - start.getTime()),
        spanCount: sorted.length,
        errorCount: sorted.filter((span) => span.status === 'error').length,
    }
}

export function buildTraceDetail(
    traceId: string,
    spans: readonly StoredTraceSpan[]
): Omit<TracesDetail, 'status'> {
    const normalized = traceId.toLowerCase()
    if (spans.length === 0) {
        return {
            traceId: normalized,
            found: false,
            startedAt: null,
            durationMs: null,
            services: [],
            spans: [],
        }
    }
    const sorted = sortStoredSpans(spans)
    const start = sorted[0]?.startedAt ?? new Date(0)
    const end = sorted.reduce(
        (latest, span) =>
            span.endedAt.getTime() > latest.getTime() ? span.endedAt : latest,
        start
    )
    const wired = sorted.map(toTracesSpan)
    const services = [...new Set(wired.map((span) => span.serviceName))]
        .filter((name) => name.length > 0)
        .sort()
    return {
        traceId: normalized,
        found: true,
        startedAt: start.toISOString(),
        durationMs: Math.max(0, end.getTime() - start.getTime()),
        services,
        spans: wired,
    }
}

export type TraceWaterfallRow = {
    readonly spanId: string
    readonly depth: number
    readonly offsetRatio: number
    readonly widthRatio: number
    readonly label: string
    readonly status: TracesSpanStatus
}

/** Trace explorer-compatible waterfall layout, bounded against parent cycles. */
export function traceWaterfallRows(
    spans: readonly TracesSpan[]
): TraceWaterfallRow[] {
    if (spans.length === 0) return []
    const start = (span: TracesSpan) => {
        const parsed = Date.parse(span.startedAt)
        return Number.isFinite(parsed) ? parsed : 0
    }
    const end = (span: TracesSpan) => start(span) + Math.max(0, span.durationMs)
    const minStart = Math.min(...spans.map(start))
    const maxEnd = Math.max(...spans.map(end))
    const total = maxEnd - minStart
    const byId = new Map(spans.map((span) => [span.spanId, span]))
    const depthOf = (span: TracesSpan): number => {
        let depth = 0
        const seen = new Set<string>([span.spanId])
        let parentId = span.parentSpanId
        while (parentId !== null && !seen.has(parentId)) {
            seen.add(parentId)
            const parent = byId.get(parentId)
            if (parent === undefined) break
            depth += 1
            parentId = parent.parentSpanId
        }
        return depth
    }
    return [...spans]
        .sort(
            (left, right) =>
                start(left) - start(right) ||
                left.spanId.localeCompare(right.spanId)
        )
        .map((span) => ({
            spanId: span.spanId,
            depth: depthOf(span),
            offsetRatio: total > 0 ? (start(span) - minStart) / total : 0,
            widthRatio:
                total > 0
                    ? Math.min(1, Math.max(0, span.durationMs / total))
                    : 1,
            label: span.name,
            status: span.status,
        }))
}

export type TraceAttributeFilter = {
    readonly key?: string
    readonly value?: string
}

/** Case-insensitive key/value attribute filtering, deterministic key order. */
export function filterTraceAttributes(
    attributes: Readonly<Record<string, string>>,
    filter: TraceAttributeFilter = {}
): (readonly [string, string])[] {
    const keyNeedle = filter.key?.trim().toLowerCase() ?? ''
    const valueNeedle = filter.value?.trim().toLowerCase() ?? ''
    return Object.entries(attributes)
        .filter(([key, value]) => {
            const keyMatch =
                keyNeedle.length === 0 || key.toLowerCase().includes(keyNeedle)
            const valueMatch =
                valueNeedle.length === 0 ||
                value.toLowerCase().includes(valueNeedle)
            return keyMatch && valueMatch
        })
        .sort(([left], [right]) => left.localeCompare(right))
}

/** `450 µs`-scale values read as milliseconds; minutes and hours stay short. */
export function formatTraceDuration(ms: number | null | undefined): string {
    if (ms === null || ms === undefined) return '—'
    if (!Number.isFinite(ms) || ms < 0) return '—'
    if (ms < 1) return `${String(Math.round(ms * 10) / 10)} ms`
    if (ms < 1_000) return `${String(Math.round(ms))} ms`
    if (ms < 60_000) return `${String(Math.round((ms / 1_000) * 10) / 10)} s`
    const totalSeconds = Math.round(ms / 1_000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    if (minutes < 60) {
        return seconds === 0
            ? `${String(minutes)} min`
            : `${String(minutes)} min ${String(seconds)} s`
    }
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest === 0
        ? `${String(hours)} h`
        : `${String(hours)} h ${String(rest)} min`
}
