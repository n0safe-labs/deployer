import type {
    ServiceObservabilityTraceQuery,
    ServiceObservabilityTraceResult,
    ServiceObservabilityTraceSummary,
} from '@deployer/bff-contracts/modules/services/service-observability'

export const TRACE_QUERY_ENV = 'OBSERVABILITY_TRACE_QUERY_URL' as const
export const TRACE_QUERY_MANUAL_PATH =
    'Set OBSERVABILITY_TRACE_QUERY_URL on the BFF to the Tempo query API origin (for example http://tempo:3200), restart the BFF, then query traces from the service metrics screen or /metrics/traces.' as const
export const TRACE_QUERY_TIMEOUT_MS = 5_000
export const MAX_TRACE_REASON_CHARS = 300

export type ServiceTraceQueryOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly fetch?: typeof fetch
    readonly now?: () => number
    readonly timeoutMs?: number
}

export type ServiceTraceQueryInput = {
    readonly serviceId: string
    readonly serviceName: string | null
    readonly query: ServiceObservabilityTraceQuery
}

function reasonOf(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

function truncate(value: string): string {
    return value.length <= MAX_TRACE_REASON_CHARS
        ? value
        : `${value.slice(0, MAX_TRACE_REASON_CHARS - 1)}…`
}

function envOf(
    options: ServiceTraceQueryOptions
): Readonly<Record<string, string | undefined>> {
    return options.env ?? process.env
}

function nowOf(options: ServiceTraceQueryOptions): number {
    return options.now?.() ?? Date.now()
}

function isoNow(options: ServiceTraceQueryOptions): string {
    return new Date(nowOf(options)).toISOString()
}

export function traceQueryUrlOf(
    env: Readonly<Record<string, string | undefined>>
): string | null {
    const raw = env[TRACE_QUERY_ENV]
    if (typeof raw !== 'string') return null
    const trimmed = raw.trim()
    return trimmed === '' ? null : trimmed.replace(/\/+$/, '')
}

export function unconfiguredTraceResult(
    options: ServiceTraceQueryOptions = {}
): ServiceObservabilityTraceResult {
    return {
        status: 'unconfigured',
        dependency: TRACE_QUERY_ENV,
        manualPath: TRACE_QUERY_MANUAL_PATH,
        generatedAt: isoNow(options),
    }
}

function unavailableTraceResult(
    reason: string,
    options: ServiceTraceQueryOptions
): ServiceObservabilityTraceResult {
    return {
        status: 'unavailable',
        dependency: TRACE_QUERY_ENV,
        reason: truncate(reason),
        generatedAt: isoNow(options),
    }
}

function clampLimit(value: number): number {
    return Math.min(200, Math.max(1, Math.trunc(value)))
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringOf(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function numberOrNull(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

function startedAtOf(entry: Record<string, unknown>): string | null {
    const iso = stringOf(entry.startTimeUnixNano)
    if (iso !== null) {
        const parsed = Number(iso)
        if (Number.isFinite(parsed)) {
            const ms = parsed > 1e15 ? parsed / 1_000_000 : parsed
            const date = new Date(ms)
            if (Number.isFinite(date.getTime())) return date.toISOString()
        }
    }
    const start =
        numberOrNull(entry.startTimeMs) ?? numberOrNull(entry.startedAtMs)
    if (start === null) return null
    const date = new Date(start)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function spanCountOf(entry: Record<string, unknown>): number {
    const spanSets = Array.isArray(entry.spanSets) ? entry.spanSets : []
    let count = 0
    for (const set of spanSets) {
        const record = asRecord(set)
        const spans =
            record !== null && Array.isArray(record.spans) ? record.spans : []
        count += spans.length
    }
    const spanCount = numberOrNull(entry.spanCount)
    return count > 0 ? count : spanCount === null ? 0 : Math.trunc(spanCount)
}

function errorCountOf(entry: Record<string, unknown>): number {
    const direct = numberOrNull(entry.errorCount)
    if (direct !== null) return Math.max(0, Math.trunc(direct))
    const spanSets = Array.isArray(entry.spanSets) ? entry.spanSets : []
    let count = 0
    for (const set of spanSets) {
        const record = asRecord(set)
        const spans =
            record !== null && Array.isArray(record.spans) ? record.spans : []
        for (const span of spans) {
            const spanRecord = asRecord(span)
            if (spanRecord === null) continue
            const status = asRecord(spanRecord.status)
            const code = status?.code ?? spanRecord.status
            if (
                code === 'STATUS_CODE_ERROR' ||
                code === 'ERROR' ||
                code === 'error'
            )
                count += 1
        }
    }
    return count
}

/** Parse only real trace summaries from a Tempo search response; malformed entries are skipped. */
export function parseServiceTraceSearch(
    payload: unknown
): readonly ServiceObservabilityTraceSummary[] | null {
    const record = asRecord(payload)
    if (record === null) return null
    const traces = record.traces
    if (!Array.isArray(traces)) return null
    const summaries: ServiceObservabilityTraceSummary[] = []
    for (const raw of traces) {
        const entry = asRecord(raw)
        if (entry === null) continue
        const traceId = stringOf(entry.traceID) ?? stringOf(entry.traceId)
        const startedAt = startedAtOf(entry)
        const durationMs = numberOrNull(entry.durationMs)
        if (traceId === null || startedAt === null || durationMs === null)
            continue
        summaries.push({
            traceId,
            rootName:
                stringOf(entry.rootTraceName) ??
                stringOf(entry.rootName) ??
                traceId,
            rootServiceName:
                stringOf(entry.rootServiceName) ??
                stringOf(entry.serviceName) ??
                'unknown',
            startedAt,
            durationMs,
            spanCount: spanCountOf(entry),
            errorCount: errorCountOf(entry),
        })
    }
    return summaries
}

function tempoQueryExpression(
    query: ServiceObservabilityTraceQuery,
    input: ServiceTraceQueryInput
): string | null {
    const service = query.service ?? input.serviceName
    const parts: string[] = []
    if (service !== null && service.trim() !== '')
        parts.push(`resource.service.name="${service.replaceAll('"', '\\"')}"`)
    if (query.operation !== undefined && query.operation.trim() !== '')
        parts.push(`name="${query.operation.replaceAll('"', '\\"')}"`)
    return parts.length === 0 ? null : `{${parts.join(' && ')}}`
}

/**
 * Service-scoped bounded trace query.
 *
 * Absent/blank env → typed `unconfigured` naming the dependency + manual path.
 * Upstream failure/timeout/invalid payload → typed `unavailable` with bounded
 * reason. Never fabricates spans; only a real `ok` answer carries traces.
 */
export async function runServiceTraceQuery(
    input: ServiceTraceQueryInput,
    options: ServiceTraceQueryOptions = {}
): Promise<ServiceObservabilityTraceResult> {
    const base = traceQueryUrlOf(envOf(options))
    if (base === null) return unconfiguredTraceResult(options)

    let origin: URL
    try {
        origin = new URL(base)
    } catch {
        return unavailableTraceResult(
            `${TRACE_QUERY_ENV} is not a valid URL`,
            options
        )
    }
    const limit = clampLimit(input.query.limit)
    const endMs =
        input.query.to !== undefined &&
        Number.isFinite(input.query.to.getTime())
            ? input.query.to.getTime()
            : nowOf(options)
    const startMs =
        input.query.from !== undefined &&
        Number.isFinite(input.query.from.getTime())
            ? input.query.from.getTime()
            : endMs - 3_600_000

    const url = new URL('/api/search', origin)
    url.searchParams.set('start', String(Math.floor(startMs / 1_000)))
    url.searchParams.set('end', String(Math.floor(endMs / 1_000)))
    url.searchParams.set('limit', String(limit))
    const expression = tempoQueryExpression(input.query, input)
    if (expression !== null) url.searchParams.set('q', expression)

    try {
        const response = await (options.fetch ?? fetch)(url.toString(), {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(
                options.timeoutMs ?? TRACE_QUERY_TIMEOUT_MS
            ),
        })
        if (!response.ok) {
            return unavailableTraceResult(
                `Tempo search answered HTTP ${String(response.status)}`,
                options
            )
        }
        let payload: unknown
        try {
            payload = await response.json()
        } catch {
            return unavailableTraceResult(
                'Tempo search returned invalid JSON',
                options
            )
        }
        const parsed = parseServiceTraceSearch(payload)
        if (parsed === null) {
            return unavailableTraceResult(
                'Tempo search response has no traces array',
                options
            )
        }
        const traces = parsed.slice(0, limit)
        return {
            status: 'ok',
            dependency: TRACE_QUERY_ENV,
            traces,
            truncated: parsed.length >= limit,
            generatedAt: isoNow(options),
        }
    } catch (error) {
        return unavailableTraceResult(
            `Tempo trace query failed: ${reasonOf(error)}`,
            options
        )
    }
}
