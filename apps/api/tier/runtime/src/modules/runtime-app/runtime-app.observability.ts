import { createHash } from 'node:crypto'

import { scrapeDescriptor, type ScrapeDescriptor } from '@deployer/capabilities'
import {
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_EMIT_MAX_LINES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    decodeRuntimeLogHistoryCursor,
    encodeRuntimeLogHistoryCursor,
    type RuntimeLogHistoryCursor,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import { redactSecrets } from '@deployer/shared/core/modules/secrets/scan'

import { canonicalJson, isRecord, isSecretLikeKey } from './runtime-app.model'

/** Typed 400 from an emitted line, history filter or metric query. */
export class RuntimeAppInvalidArgumentError extends Error {
    readonly reason: string

    constructor(reason: string, message: string) {
        super(message)
        this.name = 'RuntimeAppInvalidArgumentError'
        this.reason = reason
    }
}

/** Typed 400/412 for an opaque log-history cursor. */
export class RuntimeAppCursorError extends Error {
    readonly kind: 'invalid' | 'expired'

    constructor(kind: 'invalid' | 'expired') {
        super(
            kind === 'invalid'
                ? 'Malformed log history cursor'
                : 'Log history cursor has expired; reload history'
        )
        this.name = 'RuntimeAppCursorError'
        this.kind = kind
    }
}

/** Typed 412: a feature precondition (currently scrape configuration) is not met. */
export class RuntimeAppPreconditionError extends Error {
    readonly reason: string
    readonly details: Record<string, unknown>

    constructor(
        reason: string,
        message: string,
        details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppPreconditionError'
        this.reason = reason
        this.details = details
    }
}

/** Typed 413: emitted log payload or a line exceeds the declared bounds. */
export class RuntimeAppPayloadTooLargeError extends Error {
    readonly reason = 'payload_too_large'

    constructor(message: string) {
        super(message)
        this.name = 'RuntimeAppPayloadTooLargeError'
    }
}

export const RUNTIME_LOG_HISTORY_NIL_ID = '00000000-0000-0000-0000-000000000000'

const TRACEPARENT_PATTERN = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/

export type RuntimeLogHistoryPosition = RuntimeLogHistoryCursor

export type RuntimeLogEmitInput = {
    readonly lines: readonly {
        readonly level: 'debug' | 'info' | 'warn' | 'error'
        readonly stream?: 'stdout' | 'stderr' | undefined
        readonly message: string
        readonly fields?: Record<string, unknown> | undefined
        readonly traceId?: string | undefined
        readonly spanId?: string | undefined
        readonly at?: string | undefined
    }[]
    readonly traceparent?: string | undefined
}

export function encodeLogHistoryCursor(
    position: RuntimeLogHistoryPosition
): string {
    return encodeRuntimeLogHistoryCursor(position)
}

export function decodeLogHistoryCursor(
    raw: string
): RuntimeLogHistoryPosition | null {
    return decodeRuntimeLogHistoryCursor(raw)
}

export type RuntimeLogHistoryLine = {
    readonly id: string
    readonly at: string
    readonly receivedAt: string
    readonly level: 'debug' | 'info' | 'warn' | 'error'
    readonly stream: 'stdout' | 'stderr'
    readonly message: string
    readonly fields: Record<string, unknown>
    readonly traceparent: string | null
    readonly traceId: string | null
    readonly spanId: string | null
    readonly containerId: string
    readonly containerName: string
    readonly source: string
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly environment: string | null
}

export type RuntimeLogHistoryPage = {
    readonly lines: RuntimeLogHistoryLine[]
    readonly nextCursor: string | null
    readonly truncated: boolean
    readonly retentionFrom: string
    readonly generatedAt: string
}

export type RuntimeLogEmitResult = {
    readonly accepted: number
    readonly duplicates: number
    readonly firstId: string | null
    readonly lastId: string | null
    readonly receivedAt: string
}

export type RuntimeLogHistoryFilters = {
    readonly level?: 'debug' | 'info' | 'warn' | 'error'
    readonly stream?: 'stdout' | 'stderr'
    readonly text?: string
    readonly fields: Record<string, unknown> | null
}

export function parseLogHistoryFields(
    raw: string | undefined | null
):
    | { readonly ok: true; readonly fields: Record<string, unknown> | null }
    | { readonly ok: false } {
    if (raw === undefined || raw === null) {
        return { ok: true, fields: null }
    }
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: false }
    try {
        const parsed = JSON.parse(trimmed) as unknown
        if (!isRecord(parsed)) return { ok: false }
        return { ok: true, fields: parsed }
    } catch {
        return { ok: false }
    }
}

export type RuntimeLogHistoryQueryFilters = {
    readonly level?: 'debug' | 'info' | 'warn' | 'error'
    readonly stream?: 'stdout' | 'stderr'
    readonly text?: string
    readonly fields?: string
}

export function resolveLogHistoryFilters(
    query: RuntimeLogHistoryQueryFilters
): RuntimeLogHistoryFilters {
    const parsed = parseLogHistoryFields(query.fields)
    if (!parsed.ok) {
        throw new RuntimeAppInvalidArgumentError(
            'invalid_fields',
            'Log history fields filter must be a JSON object'
        )
    }
    return {
        ...(query.level === undefined ? {} : { level: query.level }),
        ...(query.stream === undefined ? {} : { stream: query.stream }),
        ...(query.text === undefined ? {} : { text: query.text }),
        fields: parsed.fields,
    }
}

function parseTraceparent(
    traceparent: string | undefined | null
): { readonly traceId: string; readonly spanId: string } | null {
    if (traceparent === undefined || traceparent === null) return null
    const match = TRACEPARENT_PATTERN.exec(traceparent)
    if (match === null) return null
    return { traceId: match[1] ?? '', spanId: match[2] ?? '' }
}

const SECRET_ASSIGNMENT_PATTERN =
    /\b(password|passwd|secret|token|api[_-]?key|client[_-]?secret|private[_-]?key|access[_-]?key|credential|authorization)\b["']?(\s*[=:]\s*)(?:(?:Bearer|Basic)\s+)?(?:"[^"]*"|'[^']*'|(?!\[REDACTED)[^\s,;]+)/gi

/** Mask credential shapes and secret-like assignments in free-form log text. */
export function redactLogText(text: string): string {
    return redactSecrets(text).text.replace(
        SECRET_ASSIGNMENT_PATTERN,
        (_match, key: string, separator: string) =>
            `${key}${separator}[REDACTED]`
    )
}

/** Recursively drop credential-shaped keys and mask credential shapes inside strings. */
export function redactLogFields(value: unknown): unknown {
    if (typeof value === 'string') return redactLogText(value)
    if (Array.isArray(value))
        return value.map((entry) => redactLogFields(entry))
    if (!isRecord(value)) return value
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
        if (child === undefined) continue
        if (isSecretLikeKey(key)) continue
        out[key] = redactLogFields(child)
    }
    return out
}

export type RuntimeLogEmitRecord = {
    readonly fingerprint: string
    readonly containerId: string
    readonly containerName: string
    readonly nodeId: string
    readonly serviceId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly environment: string
    readonly stream: 'stdout' | 'stderr'
    readonly level: 'debug' | 'info' | 'warn' | 'error'
    readonly message: string
    readonly fields: Record<string, unknown> | null
    readonly traceparent: string | null
    readonly traceId: string | null
    readonly spanId: string | null
    readonly organizationId: string
    readonly source: 'emit'
    readonly occurredAt: Date
    readonly receivedAt: Date
}

/**
 * Validate payload bounds, redact secrets and derive deterministic fingerprints
 * for one app emit batch. Context fields come only from the verified claims.
 */
export function prepareLogEmit(input: {
    readonly claims: WorkloadAssertionClaims
    readonly input: RuntimeLogEmitInput
    readonly now: Date
}): RuntimeLogEmitRecord[] {
    const { claims, input: body, now } = input
    const lines = body.lines
    if (lines.length > RUNTIME_LOG_EMIT_MAX_LINES) {
        throw new RuntimeAppPayloadTooLargeError(
            `A log emit batch accepts at most ${String(RUNTIME_LOG_EMIT_MAX_LINES)} lines`
        )
    }
    const requestBytes = Buffer.byteLength(JSON.stringify(lines), 'utf8')
    if (requestBytes > RUNTIME_LOG_EMIT_MAX_BYTES) {
        throw new RuntimeAppPayloadTooLargeError(
            `Serialized log lines exceed ${String(RUNTIME_LOG_EMIT_MAX_BYTES)} bytes`
        )
    }
    const traceparent = body.traceparent ?? null
    const parsedTraceparent = parseTraceparent(traceparent)
    return lines.map((line, index) => {
        if (
            Buffer.byteLength(line.message, 'utf8') >
            RUNTIME_LOG_MESSAGE_MAX_BYTES
        ) {
            throw new RuntimeAppPayloadTooLargeError(
                `Log message exceeds ${String(RUNTIME_LOG_MESSAGE_MAX_BYTES)} UTF-8 bytes`
            )
        }
        const rawFields = line.fields ?? null
        let serializedFields: string
        try {
            serializedFields = JSON.stringify(rawFields ?? {})
        } catch {
            throw new RuntimeAppInvalidArgumentError(
                'invalid_fields',
                'Log line fields must be JSON serializable'
            )
        }
        if (
            Buffer.byteLength(serializedFields, 'utf8') >
            RUNTIME_LOG_FIELDS_MAX_BYTES
        ) {
            throw new RuntimeAppPayloadTooLargeError(
                `Log line fields exceed ${String(RUNTIME_LOG_FIELDS_MAX_BYTES)} UTF-8 bytes`
            )
        }
        const occurredAt =
            line.at === undefined ? new Date(now.getTime()) : new Date(line.at)
        if (Number.isNaN(occurredAt.getTime())) {
            throw new RuntimeAppInvalidArgumentError(
                'invalid_timestamp',
                'Log line timestamp is invalid'
            )
        }
        const stream = line.stream ?? 'stdout'
        const rawMessage = line.message
        const redactedFields =
            rawFields === null
                ? null
                : (redactLogFields(rawFields) as Record<string, unknown>)
        const message = redactLogText(rawMessage)
        const fingerprint = createHash('sha256')
            .update(
                [
                    'emit',
                    claims.deploymentId,
                    occurredAt.toISOString(),
                    line.level,
                    stream,
                    rawMessage,
                    canonicalJson(rawFields ?? {}),
                    String(index),
                ].join('\u0000')
            )
            .digest('hex')
        return {
            fingerprint,
            containerId: '',
            containerName: '',
            nodeId: claims.node,
            serviceId: claims.serviceId,
            projectId: claims.projectId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            stream,
            level: line.level,
            message,
            fields: redactedFields,
            traceparent,
            traceId: line.traceId ?? parsedTraceparent?.traceId ?? null,
            spanId: line.spanId ?? parsedTraceparent?.spanId ?? null,
            organizationId: claims.organizationId,
            source: 'emit',
            occurredAt,
            receivedAt: new Date(now.getTime()),
        }
    })
}

export function summarizeLogEmit(
    records: readonly RuntimeLogEmitRecord[],
    inserted: readonly { readonly id: string; readonly fingerprint: string }[]
): {
    readonly accepted: number
    readonly duplicates: number
    readonly firstId: string | null
    readonly lastId: string | null
} {
    const idsByFingerprint = new Map(
        inserted.map((row) => [row.fingerprint, row.id] as const)
    )
    const acceptedIds: string[] = []
    for (const record of records) {
        const id = idsByFingerprint.get(record.fingerprint)
        if (id !== undefined) acceptedIds.push(id)
    }
    return {
        accepted: acceptedIds.length,
        duplicates: records.length - acceptedIds.length,
        firstId: acceptedIds[0] ?? null,
        lastId: acceptedIds[acceptedIds.length - 1] ?? null,
    }
}

export function toHistoryLine(row: RuntimeLogRow): RuntimeLogHistoryLine {
    return {
        id: row.id,
        at: row.occurredAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
        level: row.level as RuntimeLogHistoryLine['level'],
        stream: row.stream as RuntimeLogHistoryLine['stream'],
        message: row.message,
        fields: isRecord(row.fields) ? row.fields : {},
        traceparent: row.traceparent ?? null,
        traceId: row.traceId ?? null,
        spanId: row.spanId ?? null,
        containerId: row.containerId,
        containerName: row.containerName,
        source: row.source,
        serviceId: row.serviceId ?? null,
        deploymentId: row.deploymentId ?? null,
        environment: row.environment ?? null,
    }
}

/** Pure visibility predicate: only the workload's own service/deployment/environment. */
export function matchesLogHistoryScope(
    row: Pick<
        RuntimeLogRow,
        | 'organizationId'
        | 'projectId'
        | 'serviceId'
        | 'deploymentId'
        | 'environment'
    >,
    claims: WorkloadAssertionClaims
): boolean {
    if (row.serviceId !== claims.serviceId) return false
    if (row.deploymentId !== claims.deploymentId) return false
    if (row.environment !== claims.environment) return false
    if (
        row.organizationId !== null &&
        row.organizationId !== undefined &&
        row.organizationId !== claims.organizationId
    ) {
        return false
    }
    return true
}

function fieldContains(actual: unknown, expected: unknown): boolean {
    if (isRecord(expected)) {
        if (!isRecord(actual)) return false
        return Object.entries(expected).every(([key, value]) =>
            fieldContains(actual[key], value)
        )
    }
    return canonicalJson(actual) === canonicalJson(expected)
}

/** Pure match for history filters, mirroring the SQL predicates. */
export function matchesLogHistoryFilters(
    row: Pick<RuntimeLogRow, 'level' | 'stream' | 'message' | 'fields'>,
    filters: RuntimeLogHistoryFilters
): boolean {
    if (filters.level !== undefined && row.level !== filters.level) return false
    if (filters.stream !== undefined && row.stream !== filters.stream) {
        return false
    }
    if (
        filters.text !== undefined &&
        !row.message.toLowerCase().includes(filters.text.toLowerCase())
    ) {
        return false
    }
    if (filters.fields !== null) {
        if (!isRecord(row.fields)) return false
        if (!fieldContains(row.fields, filters.fields)) return false
    }
    return true
}

export type PreparedRuntimeUsageSample = {
    readonly sampleKey: string
    readonly procedure: string
    readonly bucketStart: Date
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
    readonly updatedAt: Date
}

export type RuntimeUsageSampleInput = {
    readonly sampleKey: string
    readonly procedure?: string | undefined
    readonly bucketStart: string | Date
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
}

export function prepareUsageSamples(
    claims: WorkloadAssertionClaims,
    samples: readonly RuntimeUsageSampleInput[],
    now: Date
): PreparedRuntimeUsageSample[] {
    return samples.map((sample) => {
        const bucketStart =
            sample.bucketStart instanceof Date
                ? new Date(sample.bucketStart.getTime())
                : new Date(sample.bucketStart)
        if (Number.isNaN(bucketStart.getTime())) {
            throw new RuntimeAppInvalidArgumentError(
                'invalid_bucket_start',
                'Usage sample bucketStart must be an ISO timestamp'
            )
        }
        return {
            sampleKey: [
                claims.organizationId,
                claims.serviceId,
                claims.deploymentId,
                claims.environment,
                sample.sampleKey,
            ].join(':'),
            procedure: sample.procedure ?? '',
            bucketStart,
            requests: sample.requests,
            mutations: sample.mutations,
            streamOpens: sample.streamOpens,
            rateLimitRefusals: sample.rateLimitRefusals,
            bytesIn: sample.bytesIn,
            bytesOut: sample.bytesOut,
            updatedAt: new Date(now.getTime()),
        }
    })
}

export type RuntimeUsageSampleRow = {
    readonly bucketStart: Date
    readonly procedure: string
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
}

export type RuntimeUsageBucket = {
    readonly bucketStart: string
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
    readonly sampleCount: number
}

export function aggregateUsageRows(
    rows: readonly RuntimeUsageSampleRow[],
    from: Date
): {
    readonly series: RuntimeUsageBucket[]
    readonly totals: {
        readonly requests: number
        readonly mutations: number
        readonly streamOpens: number
        readonly rateLimitRefusals: number
        readonly bytesIn: number
        readonly bytesOut: number
        readonly sampleCount: number
    } | null
    readonly sampleCount: number
} {
    const buckets = new Map<string, RuntimeUsageBucket>()
    let sampleCount = 0
    for (const row of rows) {
        if (row.bucketStart.getTime() < from.getTime()) continue
        const key = row.bucketStart.toISOString()
        const existing = buckets.get(key)
        if (existing === undefined) {
            buckets.set(key, {
                bucketStart: key,
                requests: row.requests,
                mutations: row.mutations,
                streamOpens: row.streamOpens,
                rateLimitRefusals: row.rateLimitRefusals,
                bytesIn: row.bytesIn,
                bytesOut: row.bytesOut,
                sampleCount: 1,
            })
        } else {
            buckets.set(key, {
                bucketStart: key,
                requests: existing.requests + row.requests,
                mutations: existing.mutations + row.mutations,
                streamOpens: existing.streamOpens + row.streamOpens,
                rateLimitRefusals:
                    existing.rateLimitRefusals + row.rateLimitRefusals,
                bytesIn: existing.bytesIn + row.bytesIn,
                bytesOut: existing.bytesOut + row.bytesOut,
                sampleCount: existing.sampleCount + 1,
            })
        }
        sampleCount += 1
    }
    const series = [...buckets.values()].sort((left, right) =>
        left.bucketStart.localeCompare(right.bucketStart)
    )
    if (series.length === 0) {
        return { series: [], totals: null, sampleCount: 0 }
    }
    const totals = series.reduce(
        (sum, bucket) => ({
            requests: sum.requests + bucket.requests,
            mutations: sum.mutations + bucket.mutations,
            streamOpens: sum.streamOpens + bucket.streamOpens,
            rateLimitRefusals: sum.rateLimitRefusals + bucket.rateLimitRefusals,
            bytesIn: sum.bytesIn + bucket.bytesIn,
            bytesOut: sum.bytesOut + bucket.bytesOut,
            sampleCount: sum.sampleCount + bucket.sampleCount,
        }),
        {
            requests: 0,
            mutations: 0,
            streamOpens: 0,
            rateLimitRefusals: 0,
            bytesIn: 0,
            bytesOut: 0,
            sampleCount: 0,
        }
    )
    return { series, totals, sampleCount }
}

export type RuntimeMetricKind = 'gauge' | 'counter'
export type RuntimeMetricCatalogRow = {
    readonly name: string
    readonly kind: RuntimeMetricKind
    readonly seriesCount: number
    readonly oldestAt: Date | null
    readonly newestAt: Date | null
}

export const RUNTIME_METRIC_RANGE_MS = {
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
} as const

export type RuntimeMetricRange = keyof typeof RUNTIME_METRIC_RANGE_MS

function defaultStepSeconds(spanMs: number): number {
    if (spanMs <= RUNTIME_METRIC_RANGE_MS['1h']) return 60
    if (spanMs <= RUNTIME_METRIC_RANGE_MS['6h']) return 300
    if (spanMs <= RUNTIME_METRIC_RANGE_MS['24h']) return 900
    if (spanMs <= RUNTIME_METRIC_RANGE_MS['7d']) return 3600
    return 14400
}

export type RuntimeMetricSeriesWindow = {
    readonly from: Date
    readonly to: Date
    readonly stepSeconds: number
}

export function resolveMetricSeriesWindow(
    query: {
        readonly range?: RuntimeMetricRange | undefined
        readonly stepSeconds?: number | undefined
        readonly from?: Date | undefined
        readonly to?: Date | undefined
    },
    now: Date
):
    | { readonly ok: true; readonly window: RuntimeMetricSeriesWindow }
    | { readonly ok: false; readonly reason: 'invalid_range' } {
    const range = query.range ?? '1h'
    const rangeMs = RUNTIME_METRIC_RANGE_MS[range]
    const to = query.to ?? now
    const from = query.from ?? new Date(to.getTime() - rangeMs)
    if (!(from.getTime() < to.getTime())) {
        return { ok: false, reason: 'invalid_range' }
    }
    const spanMs = to.getTime() - from.getTime()
    const stepSeconds = query.stepSeconds ?? defaultStepSeconds(spanMs)
    return { ok: true, window: { from, to, stepSeconds } }
}

export function parseMetricLabels(
    raw: string | undefined | null
):
    | { readonly ok: true; readonly labels: Record<string, string> }
    | { readonly ok: false } {
    if (raw === undefined || raw === null) {
        return { ok: true, labels: {} }
    }
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: false }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed) as unknown
    } catch {
        return { ok: false }
    }
    if (!isRecord(parsed)) return { ok: false }
    const labels: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
        if (typeof value !== 'string') return { ok: false }
        labels[key] = value
    }
    return { ok: true, labels }
}

export function mergeMetricCatalogEntries(
    entries: readonly RuntimeMetricCatalogRow[]
): RuntimeMetricCatalogRow[] {
    const merged = new Map<string, RuntimeMetricCatalogRow>()
    for (const entry of entries) {
        const key = `${entry.name}\u0000${entry.kind}`
        const existing = merged.get(key)
        if (existing === undefined) {
            merged.set(key, entry)
            continue
        }
        const oldest =
            existing.oldestAt === null
                ? entry.oldestAt
                : entry.oldestAt === null
                  ? existing.oldestAt
                  : new Date(
                        Math.min(
                            existing.oldestAt.getTime(),
                            entry.oldestAt.getTime()
                        )
                    )
        const newest =
            existing.newestAt === null
                ? entry.newestAt
                : entry.newestAt === null
                  ? existing.newestAt
                  : new Date(
                        Math.max(
                            existing.newestAt.getTime(),
                            entry.newestAt.getTime()
                        )
                    )
        merged.set(key, {
            name: existing.name,
            kind: existing.kind,
            seriesCount: Math.max(existing.seriesCount, entry.seriesCount),
            oldestAt: oldest,
            newestAt: newest,
        })
    }
    return [...merged.values()].sort((left, right) =>
        left.name === right.name
            ? left.kind.localeCompare(right.kind)
            : left.name.localeCompare(right.name)
    )
}

export type RuntimeMetricPointRow = {
    readonly at: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}

export type RuntimeMetricPoint = {
    readonly at: string
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}

export function seriesCoverage(
    points: readonly RuntimeMetricPoint[],
    window: RuntimeMetricSeriesWindow
): 'full' | 'partial' | 'none' {
    if (points.length === 0) return 'none'
    const stepMs = window.stepSeconds * 1000
    const first = new Date(points[0]?.at ?? 0).getTime()
    const last = new Date(points[points.length - 1]?.at ?? 0).getTime()
    if (
        first > window.from.getTime() + stepMs ||
        last < window.to.getTime() - stepMs
    ) {
        return 'partial'
    }
    for (let index = 1; index < points.length; index += 1) {
        const previous = new Date(points[index - 1]?.at ?? 0).getTime()
        const current = new Date(points[index]?.at ?? 0).getTime()
        if (current - previous > stepMs * 1.5) return 'partial'
    }
    return 'full'
}

export function normalizeMetricPoint(
    point: RuntimeMetricPointRow
): RuntimeMetricPoint {
    let at: string
    if (point.at instanceof Date) at = point.at.toISOString()
    else at = new Date(point.at as unknown as string).toISOString()
    return {
        at,
        min: Number(point.min),
        max: Number(point.max),
        avg: Number(point.avg),
        sum: Number(point.sum),
        samples: Number(point.samples),
    }
}

export function resolveLogScrapeDescriptor(
    settings: Readonly<Record<string, unknown>>,
    facts: {
        readonly serviceId: string
        readonly projectId: string
        readonly serviceName: string
        readonly environment: string
    }
):
    | {
          readonly ok: true
          readonly descriptor: ScrapeDescriptor
          readonly source: 'service'
      }
    | { readonly ok: false; readonly reason: string } {
    const resolution = scrapeDescriptor(settings, facts)
    if (!resolution.ok) return { ok: false, reason: resolution.reason }
    if (!resolution.descriptor.enabled) {
        return {
            ok: false,
            reason: 'observability.metrics.enabled is not enabled',
        }
    }
    return {
        ok: true,
        descriptor: resolution.descriptor,
        source: 'service',
    }
}
