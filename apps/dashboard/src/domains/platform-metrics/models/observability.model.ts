import type {
    MetricSeriesAggregation,
    MetricSeriesCoverage,
    MetricSeriesPoint,
    MetricStoreStatus,
    TraceSpan,
    TraceSpanStatus,
} from '@deployer/bff-contracts'

import {
    Releases,
    Requests,
    ServicesServiceIdLogs,
    SettingsAlerts,
} from '@/routes'

/**
 * The observability vocabulary shared by the metrics, traces and dashboards
 * screens.
 *
 * Every helper here is pure and returns a value the UI can render directly.
 * Two rules drive all of it:
 *
 * - a missing bucket is UNKNOWN, never zero: `toSeriesSegments` splits a line
 *   instead of filling the hole, and every "empty" word says so;
 * - a link is only offered when the attribute that names its target exists.
 */

// ─── Time ranges ──────────────────────────────────────────────────────────

export type RangePreset = '1h' | '6h' | '24h' | '7d'

export interface RangePresetEntry {
    value: RangePreset
    /** What the picker and the chart note say. */
    label: string
    seconds: number
    /** The bucket width the preset asks the store for. */
    stepSeconds: number
}

/** The four windows the history screens offer, each with a sensible resolution. */
const RANGE_PRESET_ENTRIES: Readonly<Record<RangePreset, RangePresetEntry>> = {
    '1h': { value: '1h', label: 'Last hour', seconds: 3_600, stepSeconds: 60 },
    '6h': {
        value: '6h',
        label: 'Last 6 hours',
        seconds: 21_600,
        stepSeconds: 300,
    },
    '24h': {
        value: '24h',
        label: 'Last 24 hours',
        seconds: 86_400,
        stepSeconds: 900,
    },
    '7d': {
        value: '7d',
        label: 'Last 7 days',
        seconds: 604_800,
        stepSeconds: 3_600,
    },
}

/** Insertion order is the picker order: 1h, 6h, 24h, 7d. */
export const RANGE_PRESETS: readonly RangePresetEntry[] =
    Object.values(RANGE_PRESET_ENTRIES)

export function rangePreset(preset: RangePreset): RangePresetEntry {
    return RANGE_PRESET_ENTRIES[preset]
}

/**
 * `[from, to]` in ISO form for a window of `seconds` ending at `now`.
 *
 * `now` is an argument, not `Date.now()` inside: the page reads its clock once
 * and every panel on it shares that anchor, so two queries cannot disagree about
 * what "the last hour" means.
 */
export function rangeOfSeconds(
    seconds: number,
    now: Date | number
): { from: string; to: string } {
    const to = new Date(now).getTime()
    const from = to - Math.max(1, seconds) * 1000
    return {
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
    }
}

export function rangeOfPreset(
    preset: RangePreset,
    now: Date | number
): { from: string; to: string } {
    return rangeOfSeconds(rangePreset(preset).seconds, now)
}

// ─── Coverage and sampler words ───────────────────────────────────────────

export interface CoverageWords {
    word: string
    tone: 'live' | 'motion' | 'idle'
    hint: string
}

/**
 * What the coverage enum means in words, with the count the reader needs to
 * judge it. `none` never becomes "0": a window with no samples is unknown.
 */
export function coverageWords(
    coverage: MetricSeriesCoverage,
    returnedBuckets: number,
    expectedBuckets: number
): CoverageWords {
    switch (coverage) {
        case 'complete':
            return {
                word: 'Complete',
                tone: 'live',
                hint: `${String(returnedBuckets)} of ${String(expectedBuckets)} expected buckets returned a sample.`,
            }
        case 'partial': {
            const missing = Math.max(0, expectedBuckets - returnedBuckets)
            return {
                word: 'Partial',
                tone: 'motion',
                hint: `Partial — ${String(missing)} of ${String(expectedBuckets)} buckets have no sample.`,
            }
        }
        case 'none':
            return {
                word: 'No stored data',
                tone: 'idle',
                hint: 'No stored data — this is unknown, not zero.',
            }
    }
}

const NEVER_RUN =
    'No stored samples yet — the sampler starts writing on its first tick; there is no backfill.'

/**
 * One honest sentence about the sampler, from its own heartbeat.
 *
 * `lastSuccessAt` is the only field that proves work happened; a tick that
 * started and failed is not progress, and a stale heartbeat is a DOWN sampler,
 * not a quiet platform.
 */
/** How the effective metric retention window was chosen. */
export function retentionSourceWords(
    source: MetricStoreStatus['rawRetentionSource']
): string {
    switch (source) {
        case 'policy':
            return 'stored policy'
        case 'environment':
            return 'environment fallback'
        case 'default':
            return 'default'
    }
}

export function storeStatusWords(status: MetricStoreStatus): string {
    if (status.lastSuccessAt === null) {
        return status.lastError === null
            ? NEVER_RUN
            : `The sampler has never completed a tick; the last error was ${status.lastError}; there is no backfill.`
    }

    const age = ageWords(status.lastSuccessAt, status.generatedAt)
    if (status.lastError !== null) {
        // A tick that wrote samples while one leg failed is a partial tick, not
        // a failed one: saying "the last tick failed" would hide the samples
        // that did land and invite a hunt for a dead sampler.
        if (status.writtenSamples > 0) {
            return `The last tick wrote ${String(status.writtenSamples)} sample${status.writtenSamples === 1 ? '' : 's'}, but one source was unavailable: ${status.lastError}. The last success was ${age} ago.`
        }
        return `The sampler's last tick failed: ${status.lastError}. The last success was ${age} ago.`
    }
    if (!status.running) {
        return `The sampler is not holding its lease; the last success was ${age} ago, so new samples may be missing.`
    }
    return `The sampler is running; the last success was ${age} ago and wrote ${String(status.writtenSamples)} sample${status.writtenSamples === 1 ? '' : 's'}.`
}

/** `3 min`, `2 h`; deterministic because both instants come from the payload. */
function ageWords(iso: string, nowIso: string): string {
    const delta = Date.parse(nowIso) - Date.parse(iso)
    if (!Number.isFinite(delta) || delta <= 0) return 'just now'
    const seconds = Math.round(delta / 1000)
    if (seconds < 60) return `${String(Math.max(1, seconds))} s`
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return `${String(minutes)} min`
    const hours = Math.round(minutes / 60)
    if (hours < 48) return `${String(hours)} h`
    return `${String(Math.round(hours / 24))} d`
}

// ─── Series geometry ──────────────────────────────────────────────────────

/** One drawable run: consecutive buckets, oldest first. */
export interface SeriesSegment {
    times: string[]
    values: number[]
}

/**
 * Split points into contiguous runs for a time-scaled chart.
 *
 * The store omits a bucket that holds no sample, so a missing interval is a gap,
 * not a value. The step is inferred from the smallest positive interval in the
 * series; an interval more than 1.5 steps is a gap and starts a new run. Nothing
 * is inserted: a gap stays empty and the chart never draws a straight line
 * through it as if it were measured.
 */
export function toSeriesSegments(
    points: readonly MetricSeriesPoint[],
    aggregation: MetricSeriesAggregation
): SeriesSegment[] {
    if (points.length === 0) return []

    const millis = points.map((point) => Date.parse(point.at))
    let step = Number.POSITIVE_INFINITY
    let previousMillis: number | null = null
    for (const at of millis) {
        if (previousMillis !== null) {
            const delta = at - previousMillis
            if (delta > 0 && delta < step) step = delta
        }
        previousMillis = at
    }
    const gapLimit = Number.isFinite(step)
        ? step * 1.5
        : Number.POSITIVE_INFINITY

    const segments: SeriesSegment[] = []
    let current: SeriesSegment = { times: [], values: [] }
    let lastMillis: number | null = null
    for (const point of points) {
        const at = Date.parse(point.at)
        if (lastMillis !== null && at - lastMillis > gapLimit) {
            segments.push(current)
            current = { times: [], values: [] }
        }
        current.times.push(point.at)
        current.values.push(point[aggregation])
        lastMillis = at
    }
    if (current.times.length > 0) segments.push(current)
    return segments
}

// ─── Trace geometry and links ─────────────────────────────────────────────

export interface TraceRow {
    spanId: string
    /** 0 for a root; one more than its parent's depth. */
    depth: number
    /** Where the bar starts inside the trace's total span, 0…1. */
    offsetRatio: number
    /** How much of the total span the bar covers, 0…1. */
    widthRatio: number
    label: string
    status: TraceSpanStatus
}

/**
 * Waterfall rows, oldest first. The total is the trace's own span: from the
 * earliest start to the latest end. A span whose parent is absent from the
 * result is treated as a root rather than dropped.
 */
export function traceRows(spans: readonly TraceSpan[]): TraceRow[] {
    if (spans.length === 0) return []

    const start = (span: TraceSpan) => {
        const at = Date.parse(span.startedAt)
        return Number.isFinite(at) ? at : 0
    }
    const end = (span: TraceSpan) => start(span) + Math.max(0, span.durationMs)

    const minStart = Math.min(...spans.map(start))
    const maxEnd = Math.max(...spans.map(end))
    const total = maxEnd - minStart
    const byId = new Map(spans.map((span) => [span.spanId, span]))

    function depthOf(span: TraceSpan): number {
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

export interface TraceLinks {
    serviceHref?: string
    deploymentHref?: string
    requestsHref?: string
    alertsHref?: string
}

/**
 * The links a trace can honestly offer, from its span attributes only.
 *
 * `deployer.request_id`/`http.request_id` open the Requests screen: the access
 * log has no per-id filter in the URL today, so the link names the screen rather
 * than pretending to select the row.
 */
export function traceLinks(
    attributes: Readonly<Record<string, string>>
): TraceLinks {
    const serviceId = firstValue(attributes, 'deployer.service_id')
    const deploymentId = firstValue(attributes, 'deployer.deployment_id')
    const requestId = firstValue(
        attributes,
        'deployer.request_id',
        'http.request_id'
    )
    const incidentId = firstValue(attributes, 'deployer.incident_id')

    return {
        ...(serviceId === undefined
            ? {}
            : {
                  serviceHref: ServicesServiceIdLogs({ serviceId }),
              }),
        ...(deploymentId === undefined
            ? {}
            : {
                  deploymentHref: Releases({}, { run: deploymentId }),
              }),
        ...(requestId === undefined ? {} : { requestsHref: Requests() }),
        ...(incidentId === undefined
            ? {}
            : {
                  alertsHref: SettingsAlerts({}, { incident: incidentId }),
              }),
    }
}

function firstValue(
    attributes: Readonly<Record<string, string>>,
    ...keys: readonly string[]
): string | undefined {
    for (const key of keys) {
        const value = attributes[key]?.trim()
        if (value !== undefined && value !== '') return value
    }
    return undefined
}

// ─── Formatting ───────────────────────────────────────────────────────────

/** `450 µs`-scale values read as milliseconds; minutes and hours stay short. */
export function formatDurationMs(ms: number): string {
    if (!Number.isFinite(ms) || ms < 0) return '—'
    if (ms < 1) return `${String(round1(ms))} ms`
    if (ms < 1_000) return `${String(Math.round(ms))} ms`
    if (ms < 60_000) return `${String(round1(ms / 1_000))} s`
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

/**
 * A metric's value with its unit. CPU and memory are shares (`%`); network and
 * block IO are kilobytes. A name that matches neither is a plain number, not a
 * guess at a unit.
 */
export function formatMetricValue(metric: string, value: number): string {
    if (!Number.isFinite(value)) return '—'
    if (
        /(^|[._-])(cpu|memory|mem|percent|usage|utilisation|utilization)([._-]|$)/i.test(
            metric
        )
    ) {
        return `${String(round1(value))}%`
    }
    if (
        /(network|net[._-]|bytes?|(^|[._-])io([._-]|$)|blkio|disk|rx|tx|traffic)/i.test(
            metric
        )
    ) {
        return `${String(Math.round(value))} KB`
    }
    return String(round1(value))
}

function round1(value: number): number {
    return Math.round(value * 10) / 10
}
