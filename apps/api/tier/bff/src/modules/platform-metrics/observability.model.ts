import { createHash } from 'node:crypto'

import type {
    MetricSeriesCoverage,
    MetricSeriesPoint,
    TraceSpan,
    TraceSpanKind,
    TraceSpanStatus,
    TraceSummary,
} from '@deployer/bff-contracts/modules/platform-metrics'

/**
 * Pure helpers behind the observability reads.
 *
 * ── WHY NOTHING HERE TOUCHES A CLOCK OR A COLLABORATOR ──────────────────────
 * A step, a coverage verdict, a series key and an OTLP projection are all
 * functions of their inputs. Keeping them pure is what lets the specs state a
 * window, an id and a payload and assert the exact answer, with no database and
 * no Tempo running.
 */

/** The target number of buckets in a series: more points are not more readable. */
export const SERIES_TARGET_POINTS = 300

/** The contract's bounds for a step; a caller may not ask for a finer resolution. */
export const MIN_STEP_SECONDS = 10
export const MAX_STEP_SECONDS = 3600

/** A bucket with fewer than this share of the expected points makes a read partial. */
export const COVERAGE_COMPLETE_RATIO = 0.95

/** How many attributes one span may carry, and how long one value may be. */
export const MAX_SPAN_ATTRIBUTES = 32
export const MAX_ATTRIBUTE_VALUE_CHARS = 500

/** One bucket's epoch seconds, floored to the step grid. */
export function bucketSecondsOf(seconds: number, stepSeconds: number): number {
    return Math.floor(seconds / stepSeconds) * stepSeconds
}

/**
 * The step to use when the caller did not pin one: as coarse as needed to stay
 * at or below {@link SERIES_TARGET_POINTS}, clamped to the contract's bounds.
 */
export function chooseStep(
    rangeSeconds: number,
    maxPoints: number = SERIES_TARGET_POINTS
): number {
    if (
        !Number.isFinite(rangeSeconds) ||
        rangeSeconds <= 0 ||
        !Number.isFinite(maxPoints) ||
        maxPoints <= 0
    ) {
        return MIN_STEP_SECONDS
    }
    const requested = Math.ceil(rangeSeconds / maxPoints)
    return Math.min(
        MAX_STEP_SECONDS,
        Math.max(MIN_STEP_SECONDS, Math.trunc(requested))
    )
}

/** How many buckets fit in `[fromMs, toMs)`; at least one for a non-empty window. */
export function expectedBucketCount(
    fromMs: number,
    toMs: number,
    stepSeconds: number
): number {
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0
    if (toMs <= fromMs || stepSeconds <= 0) return 0
    return Math.max(1, Math.ceil((toMs - fromMs) / (stepSeconds * 1_000)))
}

/**
 * The honest coverage verdict.
 *
 * Zero returned points is `none`, never `complete`: an empty window is unknown,
 * not a window that was fully measured. At or above 95 % of the expected
 * buckets is `complete`; anything below is `partial`.
 */
export function coverageOf(
    returnedBuckets: number,
    expectedBuckets: number
): MetricSeriesCoverage {
    if (returnedBuckets <= 0) return 'none'
    if (expectedBuckets <= 0) return 'complete'
    return returnedBuckets >= expectedBuckets * COVERAGE_COMPLETE_RATIO
        ? 'complete'
        : 'partial'
}

/**
 * A series key is a stable hash of `(source, service, metric, labels)`.
 *
 * The labels are sorted before serialization, so two writers that built the
 * same bag in a different order produce the same key and one series, not two.
 */
export type SeriesKeyInput = {
    readonly source: string
    readonly serviceId: string | null
    readonly metric: string
    readonly labels: Readonly<Record<string, string>>
}

export function seriesKeyOf(input: SeriesKeyInput): string {
    const sorted = Object.entries(input.labels).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0
    )
    const canonicalLabels = JSON.stringify(Object.fromEntries(sorted))
    return createHash('sha256')
        .update(
            `${input.source}|${input.serviceId ?? 'none'}|${input.metric}|${canonicalLabels}`
        )
        .digest('hex')
}

/** A span id as a chart labels its parent: `root`, or the first eight hex digits. */
export function traceParentLabel(parentSpanId: string | null): string {
    if (parentSpanId === null || parentSpanId.length === 0) return 'root'
    return parentSpanId.slice(0, 8)
}

/**
 * A trace/span id in the OTLP JSON's two encodings: lowercase hex, or base64.
 *
 * A hex id is accepted only at the two legal widths (16 or 32 characters);
 * otherwise the value is decoded as base64 and must land on the same widths.
 * Anything that decodes to neither is unreadable, not a new id.
 */
export function canonicalId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (/^[0-9a-f]{16}$/i.test(trimmed) || /^[0-9a-f]{32}$/i.test(trimmed)) {
        return trimmed.toLowerCase()
    }
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) return null
    const standard = trimmed.replace(/-/g, '+').replace(/_/g, '/')
    const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4)
    let buffer: Buffer
    try {
        buffer = Buffer.from(padded, 'base64')
    } catch {
        return null
    }
    const hex = buffer.toString('hex')
    return hex.length === 16 || hex.length === 32 ? hex : null
}

/** Epoch seconds → ISO; null for a missing or non-finite value. */
export function isoOfSeconds(seconds: number): string | null {
    if (!Number.isFinite(seconds)) return null
    return new Date(seconds * 1_000).toISOString()
}

/** A span id is exactly 8 bytes: a 16-byte trace id in that field is unreadable. */
function canonicalSpanId(value: unknown): string | null {
    const id = canonicalId(value)
    return id !== null && id.length === 16 ? id : null
}

/** A trace id is exactly 16 bytes. */
function canonicalTraceId(value: unknown): string | null {
    const id = canonicalId(value)
    return id !== null && id.length === 32 ? id : null
}

/** Epoch milliseconds → ISO; null for a missing or non-finite value. */
export function isoOfMs(milliseconds: number): string | null {
    if (!Number.isFinite(milliseconds)) return null
    return new Date(milliseconds).toISOString()
}

/**
 * Tempo's `startTimeUnixNano` is a string because a nanosecond epoch exceeds
 * `Number.MAX_SAFE_INTEGER` fidelity; the millisecond value is still exact
 * enough for a display. Accepts a number for a payload that already normalized.
 */
export function isoOfNano(value: unknown): string | null {
    if (value === null || value === undefined) return null
    const nanoseconds = Number(value)
    if (!Number.isFinite(nanoseconds)) return null
    return isoOfMs(nanoseconds / 1_000_000)
}

/** Clamp a requested window's start to the source's retention start. */
export type ClampedRange = {
    readonly from: Date
    readonly to: Date
    readonly clamped: boolean
}

export function clampRange(
    from: Date,
    to: Date,
    cutoff: Date | null
): ClampedRange {
    if (cutoff === null || from.getTime() >= cutoff.getTime()) {
        return { from, to, clamped: false }
    }
    const start = cutoff.getTime() <= to.getTime() ? cutoff : to
    return { from: start, to, clamped: true }
}

/** A `0` that means "absent" for an aggregate; never used to fill a point. */
export function numberOrZero(value: unknown): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function textOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordsOf(value: unknown): Record<string, unknown>[] {
    if (!Array.isArray(value)) return []
    return value.filter(isRecord)
}

/** A primitive rendered as text, or null when it is not one. */
function scalarText(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    return null
}

/** The first non-empty string; `||` would hide a meaningful empty value. */
function firstText(...values: readonly (string | null)[]): string {
    for (const value of values) {
        if (value !== null && value !== '') return value
    }
    return ''
}

/** The OTLP attribute value union, rendered to the one string a UI can show. */
function attributeValueText(value: unknown, depth = 0): string {
    if (value === null || value === undefined || depth > 4) return ''
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    if (!isRecord(value)) return ''
    if (typeof value.stringValue === 'string') return value.stringValue
    if (value.intValue !== undefined && value.intValue !== null) {
        return scalarText(value.intValue) ?? ''
    }
    if (value.doubleValue !== undefined && value.doubleValue !== null) {
        return scalarText(value.doubleValue) ?? ''
    }
    if (typeof value.boolValue === 'boolean') return String(value.boolValue)
    if (isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values)) {
        return value.arrayValue.values
            .map((entry) => attributeValueText(entry, depth + 1))
            .filter((text) => text.length > 0)
            .join(',')
    }
    if (
        isRecord(value.kvlistValue) &&
        Array.isArray(value.kvlistValue.values)
    ) {
        return value.kvlistValue.values
            .map((entry) => {
                if (!isRecord(entry)) return ''
                const key = textOf(entry.key)
                const text = attributeValueText(entry.value, depth + 1)
                return key.length > 0 && text.length > 0 ? `${key}=${text}` : ''
            })
            .filter((text) => text.length > 0)
            .join(',')
    }
    return ''
}

/**
 * The OTLP attribute array → a bounded string map.
 *
 * Empty keys/values are skipped (an empty label is not a fact), the map is
 * capped at {@link MAX_SPAN_ATTRIBUTES}, and each value is truncated so one
 * pathological attribute cannot bloat a response.
 */
export function attributesToMap(
    value: unknown,
    base: Readonly<Record<string, string>> = {}
): Record<string, string> {
    const attributes: Record<string, string> = {}
    let count = 0
    for (const [key, text] of Object.entries(base)) {
        if (count >= MAX_SPAN_ATTRIBUTES) break
        attributes[key] = text.slice(0, MAX_ATTRIBUTE_VALUE_CHARS)
        count += 1
    }
    for (const entry of recordsOf(value)) {
        if (count >= MAX_SPAN_ATTRIBUTES) break
        const key = textOf(entry.key)
        const text = attributeValueText(entry.value)
        if (key.length === 0 || text.length === 0) continue
        attributes[key] = text.slice(0, MAX_ATTRIBUTE_VALUE_CHARS)
        count += 1
    }
    return attributes
}

const SPAN_KINDS: readonly TraceSpanKind[] = [
    'unknown',
    'internal',
    'server',
    'client',
    'producer',
    'consumer',
]

/** OTLP kind: the numeric enum, or the `SPAN_KIND_*` spelling some JSON uses. */
export function spanKindOf(value: unknown): TraceSpanKind {
    if (typeof value === 'number' && Number.isInteger(value)) {
        return SPAN_KINDS[value] ?? 'unknown'
    }
    if (typeof value !== 'string') return 'unknown'
    const word = value.toUpperCase().replace(/^SPAN_KIND_/, '')
    switch (word) {
        case 'INTERNAL':
            return 'internal'
        case 'SERVER':
            return 'server'
        case 'CLIENT':
            return 'client'
        case 'PRODUCER':
            return 'producer'
        case 'CONSUMER':
            return 'consumer'
        default:
            return 'unknown'
    }
}

/** OTLP status: 0 unset, 1 ok, 2 error; the string spelling is accepted too. */
export function spanStatusOf(value: unknown): TraceSpanStatus {
    const code = isRecord(value) ? value.code : value
    if (code === 2 || code === '2' || code === 'ERROR') return 'error'
    if (code === 1 || code === '1' || code === 'OK') return 'ok'
    if (typeof code === 'string') {
        const word = code.toUpperCase().replace(/^STATUS_CODE_/, '')
        if (word === 'ERROR') return 'error'
        if (word === 'OK') return 'ok'
    }
    return 'unset'
}

/** One OTLP span, or null when its ids or start do not decode. */
function parseSpan(
    raw: Record<string, unknown>,
    resourceAttributes: Readonly<Record<string, string>>,
    serviceName: string,
    traceId: string
): { span: TraceSpan; startMs: number; endMs: number } | null {
    const spanId = canonicalSpanId(raw.spanId ?? raw.spanID)
    if (spanId === null) return null
    const startMs = Number(raw.startTimeUnixNano) / 1_000_000
    if (!Number.isFinite(startMs)) return null
    const endNano = Number(raw.endTimeUnixNano)
    const endMs = Number.isFinite(endNano) ? endNano / 1_000_000 : startMs
    const durationMs =
        Number.isFinite(endMs) && endMs >= startMs
            ? endMs - startMs
            : numberOrZero(raw.durationMs)
    return {
        span: {
            traceId,
            spanId,
            parentSpanId: canonicalSpanId(raw.parentSpanId ?? raw.parentSpanID),
            name: textOf(raw.name),
            serviceName: firstText(
                textOf(raw.serviceName),
                serviceName,
                textOrNull(resourceAttributes['service.name'])
            ),
            kind: spanKindOf(raw.kind),
            startedAt: isoOfMs(startMs) ?? new Date(0).toISOString(),
            durationMs,
            status: spanStatusOf(raw.status),
            attributes: attributesToMap(raw.attributes, resourceAttributes),
        },
        startMs,
        endMs,
    }
}

export type ParsedTrace = {
    readonly startedAt: string | null
    readonly durationMs: number | null
    readonly services: string[]
    readonly spans: TraceSpan[]
}

const EMPTY_TRACE: ParsedTrace = {
    startedAt: null,
    durationMs: null,
    services: [],
    spans: [],
}

/**
 * Tempo's OTLP JSON → one trace detail.
 *
 * `batches` (Tempo's v2 JSON) and `resourceSpans` (the OTLP spelling) are both
 * accepted. A span whose ids or timestamps do not decode is skipped rather than
 * rendered with an invented id; the caller reports the honest remainder.
 */
export function parseTempoTrace(
    payload: unknown,
    traceId: string
): ParsedTrace {
    if (!isRecord(payload)) return EMPTY_TRACE
    const batches =
        recordsOf(payload.batches).length > 0
            ? recordsOf(payload.batches)
            : recordsOf(payload.resourceSpans)
    if (batches.length === 0) return EMPTY_TRACE

    const parsed: { span: TraceSpan; startMs: number; endMs: number }[] = []
    let minStart = Number.POSITIVE_INFINITY
    let maxEnd = Number.NEGATIVE_INFINITY

    for (const batch of batches) {
        const resource = isRecord(batch.resource) ? batch.resource : {}
        const resourceAttributes = attributesToMap(resource.attributes)
        const serviceName = firstText(
            textOf(resource.serviceName),
            textOrNull(resourceAttributes['service.name'])
        )
        const scopes =
            recordsOf(batch.scopeSpans).length > 0
                ? recordsOf(batch.scopeSpans)
                : recordsOf(batch.instrumentationLibrarySpans)
        for (const scope of scopes) {
            for (const rawSpan of recordsOf(scope.spans)) {
                const result = parseSpan(
                    rawSpan,
                    resourceAttributes,
                    serviceName,
                    traceId
                )
                if (result === null) continue
                parsed.push(result)
                if (result.startMs < minStart) minStart = result.startMs
                if (result.endMs > maxEnd) maxEnd = result.endMs
            }
        }
    }

    if (parsed.length === 0) return EMPTY_TRACE
    parsed.sort((left, right) => {
        if (left.startMs !== right.startMs) {
            return left.startMs - right.startMs
        }
        return left.span.name.localeCompare(right.span.name)
    })
    const spans = parsed.map((entry) => entry.span)
    const services = [...new Set(spans.map((span) => span.serviceName))]
        .filter((name) => name.length > 0)
        .sort()
    return {
        startedAt: isoOfMs(minStart),
        durationMs: Math.max(0, maxEnd - minStart),
        services,
        spans,
    }
}

/** Tempo's span-set counters or its flat `spanCount`, whichever the payload carries. */
function spanCountOf(raw: Record<string, unknown>): number {
    if (Array.isArray(raw.spanSets)) {
        return recordsOf(raw.spanSets).reduce(
            (total, set) => total + recordsOf(set.spans).length,
            0
        )
    }
    return Math.trunc(numberOrZero(raw.spanCount))
}

/**
 * Tempo's `{ traces: [...] }` search payload → the screen's summaries.
 *
 * `limit` bounds the answer; the caller sets `truncated` when the store
 * answered exactly `limit` rows.
 */
export function parseTempoSearch(
    payload: unknown,
    limit: number
): TraceSummary[] {
    if (!isRecord(payload)) return []
    const summaries: TraceSummary[] = []
    for (const raw of recordsOf(payload.traces)) {
        if (summaries.length >= limit) break
        const traceId = canonicalTraceId(raw.traceID ?? raw.traceId)
        if (traceId === null) continue
        summaries.push({
            traceId,
            rootName: textOf(raw.rootTraceName ?? raw.rootName ?? raw.name),
            rootServiceName: textOf(raw.rootServiceName),
            startedAt:
                isoOfNano(raw.startTimeUnixNano) ??
                isoOfNano(raw.startTimeUnixNanos) ??
                new Date(0).toISOString(),
            durationMs: numberOrZero(raw.durationMs),
            spanCount: spanCountOf(raw),
            errorCount: Math.trunc(
                numberOrZero(raw.traceErrors ?? raw.errorCount)
            ),
            matchedOn: textOrNull(raw.matchedOn ?? raw.matched),
        })
    }
    return summaries
}

/**
 * The TraceQL a search builds. No terms means no `q` at all: Tempo's unfiltered
 * search is cheaper and returns every recent trace, which is what an empty
 * search box asks for.
 */
export function tempoQueryOf(query: {
    readonly service: string | null
    readonly operation: string | null
    readonly minDurationMs: number | null
}): string | null {
    const clauses: string[] = []
    if (query.service !== null && query.service.length > 0) {
        clauses.push(
            `resource.service.name = "${escapeTraceQl(query.service)}"`
        )
    }
    if (query.operation !== null && query.operation.length > 0) {
        clauses.push(`name = "${escapeTraceQl(query.operation)}"`)
    }
    if (
        query.minDurationMs !== null &&
        Number.isFinite(query.minDurationMs) &&
        query.minDurationMs >= 0
    ) {
        clauses.push(`duration > ${String(Math.trunc(query.minDurationMs))}ms`)
    }
    if (clauses.length === 0) return null
    return `{ ${clauses.join(' && ')} }`
}

/** The two characters that end a TraceQL string literal. */
function escapeTraceQl(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/** The screen's point, from a raw aggregate row. */
export function toSeriesPoint(row: {
    readonly at: Date | string
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}): MetricSeriesPoint {
    return {
        at:
            typeof row.at === 'string'
                ? new Date(row.at).toISOString()
                : row.at.toISOString(),
        avg: row.avg,
        min: row.min,
        max: row.max,
        sum: row.sum,
        samples: row.samples,
    }
}
