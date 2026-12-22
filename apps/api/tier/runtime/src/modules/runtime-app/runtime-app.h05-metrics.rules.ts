import { createHash } from 'node:crypto'

import type {
    RuntimeMetricEmitInput,
    RuntimeMetricScrapeConfigSetInput,
    RuntimeMetricStreamQuery,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    RUNTIME_METRIC_EMIT_MAX_BYTES,
    RUNTIME_METRIC_EMIT_MAX_POINTS,
    runtimeMetricEmitInputSchema,
    runtimeMetricScrapeConfigSetInputSchema,
    runtimeMetricStreamQuerySchema,
} from '@deployer/runtime-app-contracts'

import { RuntimeAppG03InvalidArgumentError } from './runtime-app.g03.errors'

/**
 * Pure H05 metric rules: validation, canonical series keys, idempotency
 * hashing, scrape-config normalization/masking, histogram bucketing and the
 * bounded stream wake signal. No database or network access here.
 */

export const RUNTIME_H05_METRICS_LISTEN_CHANNEL =
    'deployer_service_metric_samples_changes'
export const RUNTIME_H05_METRICS_RAW_RETENTION_HOURS_DEFAULT = 48
export const RUNTIME_H05_METRICS_EMITS_PER_MINUTE_DEFAULT = 120
export const RUNTIME_H05_METRICS_POINTS_PER_HOUR_DEFAULT = 50_000
export const RUNTIME_H05_METRICS_FUTURE_SKEW_MS_DEFAULT = 5 * 60 * 1000
export const RUNTIME_H05_METRICS_PAST_AGE_MS_DEFAULT = 24 * 60 * 60 * 1000
export const RUNTIME_H05_METRICS_STREAM_PAGE_LIMIT = 200
export const RUNTIME_H05_METRICS_STREAM_BACKPRESSURE_LIMIT = 64
export const RUNTIME_H05_METRICS_HISTOGRAM_DEFAULT_BUCKET_SECONDS = 60
export const RUNTIME_H05_METRICS_SCRAPE_DEPENDENCY = 'metrics-scraper'
export const RUNTIME_H05_METRICS_SCRAPE_MANUAL_PATH =
    'Operator -> Runtime -> Metrics -> Scrape configuration'

export class RuntimeH05MetricsPayloadTooLargeError extends Error {
    readonly reason = 'payload_too_large'

    constructor(message: string) {
        super(message)
        this.name = 'RuntimeH05MetricsPayloadTooLargeError'
    }
}

export type PreparedMetricSample = {
    readonly organizationId: string
    readonly projectId: string
    readonly environmentId: string
    readonly environment: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly seriesKey: string
    readonly source: 'service'
    readonly metric: string
    readonly kind: 'gauge' | 'counter'
    readonly value: number
    readonly labels: Record<string, string>
    readonly observedAt: Date
    readonly expiresAt: Date
}

export type PreparedMetricEmit = {
    readonly samples: readonly PreparedMetricSample[]
    readonly requestHash: string
    readonly fingerprint: string
    readonly firstAt: Date
    readonly lastAt: Date
    readonly names: readonly string[]
}

export type MetricEmitLimits = {
    readonly futureSkewMs: number
    readonly pastAgeMs: number
    readonly rawRetentionHours: number
}

function boundedIntEnv(
    env: Readonly<Record<string, string | undefined>> | undefined,
    key: string,
    fallback: number,
    min: number,
    max: number
): number {
    const raw = env?.[key]
    if (raw === undefined) return fallback
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) return fallback
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed)) return fallback
    return Math.min(max, Math.max(min, parsed))
}

export function metricEmitLimits(
    env: Readonly<Record<string, string | undefined>> | undefined = process.env
): MetricEmitLimits {
    return {
        futureSkewMs: boundedIntEnv(
            env,
            'RUNTIME_APP_METRICS_MAX_FUTURE_SKEW_MS',
            RUNTIME_H05_METRICS_FUTURE_SKEW_MS_DEFAULT,
            0,
            24 * 60 * 60 * 1000
        ),
        pastAgeMs: boundedIntEnv(
            env,
            'RUNTIME_APP_METRICS_MAX_PAST_AGE_MS',
            RUNTIME_H05_METRICS_PAST_AGE_MS_DEFAULT,
            0,
            30 * 24 * 60 * 60 * 1000
        ),
        rawRetentionHours: boundedIntEnv(
            env,
            'RUNTIME_APP_METRICS_RAW_RETENTION_HOURS',
            RUNTIME_H05_METRICS_RAW_RETENTION_HOURS_DEFAULT,
            1,
            24 * 30
        ),
    }
}

export function metricEmitRateLimits(
    env: Readonly<Record<string, string | undefined>> | undefined = process.env
): { readonly emitsPerMinute: number; readonly pointsPerHour: number } {
    return {
        emitsPerMinute: boundedIntEnv(
            env,
            'RUNTIME_APP_METRICS_EMITS_PER_MINUTE',
            RUNTIME_H05_METRICS_EMITS_PER_MINUTE_DEFAULT,
            1,
            100_000
        ),
        pointsPerHour: boundedIntEnv(
            env,
            'RUNTIME_APP_METRICS_POINTS_PER_HOUR',
            RUNTIME_H05_METRICS_POINTS_PER_HOUR_DEFAULT,
            1,
            10_000_000
        ),
    }
}

function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    switch (typeof value) {
        case 'string':
        case 'number':
        case 'boolean':
            return JSON.stringify(value)
        case 'undefined':
        case 'function':
        case 'symbol':
            return 'null'
        case 'bigint':
            return JSON.stringify(value.toString())
        case 'object': {
            if (Array.isArray(value)) {
                return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`
            }
            const record = value as Record<string, unknown>
            const keys = Object.keys(record).sort()
            return `{${keys
                .filter((key) => record[key] !== undefined)
                .map(
                    (key) =>
                        `${JSON.stringify(key)}:${canonicalJson(record[key])}`
                )
                .join(',')}}`
        }
        default:
            return 'null'
    }
}

export function canonicalMetricRequestHash(input: unknown): string {
    return createHash('sha256')
        .update(canonicalJson(input), 'utf8')
        .digest('hex')
}

function sortedLabels(labels: Record<string, string>): Record<string, string> {
    const sorted: Record<string, string> = {}
    for (const key of Object.keys(labels).sort()) {
        const value = labels[key]
        if (value !== undefined) sorted[key] = value
    }
    return sorted
}

export function metricSeriesKey(input: {
    readonly serviceId: string
    readonly metric: string
    readonly kind: string
    readonly labels: Readonly<Record<string, string>>
}): string {
    const labels = Object.entries(input.labels)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${value}`)
        .join(',')
    return createHash('sha256')
        .update(
            `${input.serviceId}\u0000${input.metric}\u0000${input.kind}\u0000${labels}`,
            'utf8'
        )
        .digest('hex')
}

export function prepareMetricEmit(input: {
    readonly claims: WorkloadAssertionClaims
    readonly body: unknown
    readonly now: Date
    readonly env?: Readonly<Record<string, string | undefined>> | undefined
}): PreparedMetricEmit {
    const { claims, body, now } = input
    let rawBytes: number
    try {
        rawBytes = Buffer.byteLength(JSON.stringify(body) ?? '', 'utf8')
    } catch {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_emit_payload',
            'Metric emit payload is invalid'
        )
    }
    if (rawBytes > RUNTIME_METRIC_EMIT_MAX_BYTES) {
        throw new RuntimeH05MetricsPayloadTooLargeError(
            'Metric emit payload exceeds the declared bound'
        )
    }
    const parsed = runtimeMetricEmitInputSchema.safeParse(body)
    if (!parsed.success) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_emit_payload',
            'Metric emit payload is invalid'
        )
    }
    const payload: RuntimeMetricEmitInput = parsed.data
    if (payload.points.length > RUNTIME_METRIC_EMIT_MAX_POINTS) {
        throw new RuntimeH05MetricsPayloadTooLargeError(
            'Metric emit batch exceeds the declared bound'
        )
    }
    const limits = metricEmitLimits(input.env)
    const nowMs = now.getTime()
    const samples: PreparedMetricSample[] = []
    const names: string[] = []
    const seenNames = new Set<string>()
    let firstMs = Number.POSITIVE_INFINITY
    let lastMs = Number.NEGATIVE_INFINITY
    for (const point of payload.points) {
        const atMs = point.at === undefined ? nowMs : Date.parse(point.at)
        if (!Number.isFinite(atMs)) {
            throw new RuntimeAppG03InvalidArgumentError(
                'invalid_timestamp',
                'Metric sample timestamp is invalid'
            )
        }
        if (atMs - nowMs > limits.futureSkewMs) {
            throw new RuntimeAppG03InvalidArgumentError(
                'timestamp_in_future',
                'Metric sample timestamp is too far in the future'
            )
        }
        if (nowMs - atMs > limits.pastAgeMs) {
            throw new RuntimeAppG03InvalidArgumentError(
                'timestamp_too_old',
                'Metric sample timestamp is too old'
            )
        }
        const labels = sortedLabels(point.labels ?? {})
        const observedAt = new Date(atMs)
        const expiresAt = new Date(
            atMs + limits.rawRetentionHours * 60 * 60 * 1000
        )
        samples.push({
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: claims.environment,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            workloadId: claims.sub,
            seriesKey: metricSeriesKey({
                serviceId: claims.serviceId,
                metric: point.name,
                kind: point.kind,
                labels,
            }),
            source: 'service',
            metric: point.name,
            kind: point.kind,
            value: point.value,
            labels,
            observedAt,
            expiresAt,
        })
        firstMs = Math.min(firstMs, atMs)
        lastMs = Math.max(lastMs, atMs)
        if (!seenNames.has(point.name) && seenNames.size < 20) {
            seenNames.add(point.name)
            names.push(point.name)
        }
    }
    const requestHash = canonicalMetricRequestHash({
        points: payload.points,
        idempotencyKey: payload.idempotencyKey ?? null,
    })
    return {
        samples,
        requestHash,
        fingerprint: requestHash,
        firstAt: new Date(firstMs),
        lastAt: new Date(lastMs),
        names,
    }
}

export function parseMetricStreamLabels(
    raw: string | undefined
): Record<string, string> | undefined {
    if (raw === undefined) return undefined
    const trimmed = raw.trim()
    if (trimmed === '') {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed) as unknown
    } catch {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    const record = parsed as Record<string, unknown>
    if (Object.keys(record).length > 32) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_labels',
            'Too many metric label filters'
        )
    }
    const labels: Record<string, string> = {}
    for (const [key, value] of Object.entries(record)) {
        if (typeof value !== 'string' || value.length > 256) {
            throw new RuntimeAppG03InvalidArgumentError(
                'invalid_labels',
                'Metric labels must be a JSON object of string values'
            )
        }
        labels[key] = value
    }
    return sortedLabels(labels)
}

export type NormalizedMetricStreamQuery = {
    readonly metric?: string
    readonly labels?: Record<string, string>
    readonly after?: string
    readonly tail: number
    readonly follow: boolean
    readonly mode: 'raw' | 'histogram'
    readonly bucketSeconds: number
    readonly since?: Date
    readonly until?: Date
}

export function normalizeMetricStreamQuery(
    query: unknown
): NormalizedMetricStreamQuery {
    const parsed = runtimeMetricStreamQuerySchema.safeParse(query ?? {})
    if (!parsed.success) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_stream_query',
            'Metric stream query is invalid'
        )
    }
    const value: RuntimeMetricStreamQuery = parsed.data
    if (
        value.since !== undefined &&
        value.until !== undefined &&
        value.since.getTime() > value.until.getTime()
    ) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_stream_range',
            'Metric stream time range is invalid'
        )
    }
    if (
        value.after !== undefined &&
        decodeMetricStreamCursor(value.after) === null
    ) {
        throw new RuntimeAppG03InvalidArgumentError(
            'cursor_invalid',
            'Metric stream cursor is invalid'
        )
    }
    const labels = parseMetricStreamLabels(value.labels)
    return {
        ...(value.metric === undefined ? {} : { metric: value.metric }),
        ...(labels === undefined ? {} : { labels }),
        ...(value.after === undefined ? {} : { after: value.after }),
        tail: value.tail,
        follow: value.follow,
        mode: value.mode,
        bucketSeconds:
            value.bucketSeconds ??
            RUNTIME_H05_METRICS_HISTOGRAM_DEFAULT_BUCKET_SECONDS,
        ...(value.since === undefined ? {} : { since: value.since }),
        ...(value.until === undefined ? {} : { until: value.until }),
    }
}

export type MetricStreamCursor = {
    readonly at: string
    readonly atMs: number
    readonly id: string
}

export function encodeMetricStreamCursor(input: {
    readonly at: string | Date
    readonly id: string
}): string {
    const date = input.at instanceof Date ? input.at : new Date(input.at)
    if (!Number.isFinite(date.getTime()) || input.id === '') {
        throw new TypeError('Invalid metric stream cursor input')
    }
    return `msm_${Buffer.from(
        JSON.stringify([date.toISOString(), input.id]),
        'utf8'
    ).toString('base64url')}`
}

export function decodeMetricStreamCursor(
    raw: string
): MetricStreamCursor | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith('msm_') ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice(4)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        parsed[1] === ''
    ) {
        return null
    }
    const atMs = Date.parse(parsed[0])
    if (!Number.isFinite(atMs)) return null
    return { at: new Date(atMs).toISOString(), atMs, id: parsed[1] }
}

export function compareMetricStreamCursors(
    left: Pick<MetricStreamCursor, 'atMs' | 'id'>,
    right: Pick<MetricStreamCursor, 'atMs' | 'id'>
): number {
    if (left.atMs !== right.atMs) return left.atMs - right.atMs
    return left.id.localeCompare(right.id)
}

export type NormalizedScrapeConfig = {
    readonly enabled: boolean
    readonly path: string
    readonly port: number
    readonly scheme: 'http' | 'https'
    readonly intervalSeconds: number
    readonly timeoutMs: number
    readonly labels: Record<string, string>
    readonly authSecretRef:
        | { readonly kind: 'keep' }
        | { readonly kind: 'clear' }
        | { readonly kind: 'set'; readonly value: string }
    readonly expectedVersion?: number
}

export function normalizeScrapeConfigInput(
    input: unknown
): NormalizedScrapeConfig {
    const parsed = runtimeMetricScrapeConfigSetInputSchema.safeParse(input)
    if (!parsed.success) {
        throw new RuntimeAppG03InvalidArgumentError(
            'invalid_scrape_config',
            'Scrape configuration is invalid'
        )
    }
    const value: RuntimeMetricScrapeConfigSetInput = parsed.data
    let authSecretRef: NormalizedScrapeConfig['authSecretRef']
    if (value.authSecretRef === undefined) {
        authSecretRef = { kind: 'keep' }
    } else if (value.authSecretRef === null) {
        authSecretRef = { kind: 'clear' }
    } else {
        const trimmed = value.authSecretRef.trim()
        if (trimmed === '') {
            authSecretRef = { kind: 'clear' }
        } else if (
            trimmed.length > 512 ||
            /\s/.test(trimmed) ||
            /\u0000/.test(trimmed)
        ) {
            throw new RuntimeAppG03InvalidArgumentError(
                'invalid_auth_secret_ref',
                'Scrape auth secret reference is invalid'
            )
        } else {
            authSecretRef = { kind: 'set', value: trimmed }
        }
    }
    return {
        enabled: value.enabled,
        path: value.path,
        port: value.port,
        scheme: value.scheme,
        intervalSeconds: value.intervalSeconds,
        timeoutMs: value.timeoutMs,
        labels: sortedLabels(value.labels ?? {}),
        authSecretRef,
        ...(value.expectedVersion === undefined
            ? {}
            : { expectedVersion: value.expectedVersion }),
    }
}

export function maskScrapeSecretRef(ref: string | null): string | null {
    if (ref === null) return null
    if (ref.length <= 4) return '****'
    return `****${ref.slice(-4)}`
}

export function scrapeConfigFingerprint(input: {
    readonly path: string
    readonly port: number
    readonly scheme: string
    readonly intervalSeconds: number
    readonly timeoutMs: number
    readonly labels: Record<string, string>
}): string {
    return createHash('sha256')
        .update(canonicalJson(input), 'utf8')
        .digest('hex')
}

export type MetricHistogramBucket<T> = {
    readonly bucketStart: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly count: number
    readonly rows: readonly T[]
}

export function bucketMetricSamples<
    T extends { readonly observedAt: Date; readonly value: number },
>(rows: readonly T[], bucketSeconds: number): MetricHistogramBucket<T>[] {
    const bucketMs = bucketSeconds * 1000
    const buckets = new Map<
        number,
        {
            rows: T[]
            min: number
            max: number
            sum: number
        }
    >()
    for (const row of rows) {
        const start = Math.floor(row.observedAt.getTime() / bucketMs) * bucketMs
        const existing = buckets.get(start)
        if (existing === undefined) {
            buckets.set(start, {
                rows: [row],
                min: row.value,
                max: row.value,
                sum: row.value,
            })
        } else {
            existing.rows.push(row)
            existing.min = Math.min(existing.min, row.value)
            existing.max = Math.max(existing.max, row.value)
            existing.sum += row.value
        }
    }
    return [...buckets.entries()]
        .sort(([left], [right]) => left - right)
        .map(([start, bucket]) => ({
            bucketStart: new Date(start),
            min: bucket.min,
            max: bucket.max,
            avg: bucket.sum / bucket.rows.length,
            sum: bucket.sum,
            count: bucket.rows.length,
            rows: bucket.rows,
        }))
}

/** Bounded event-driven wake signal coalescing LISTEN notifications. */
export class MetricStreamSignal {
    private pending = 0
    private overflowed = false
    private disposed = false
    private readonly waiters: Array<() => void> = []

    constructor(
        private readonly maxPending: number = RUNTIME_H05_METRICS_STREAM_BACKPRESSURE_LIMIT
    ) {}

    get isDisposed(): boolean {
        return this.disposed
    }

    notify(): void {
        if (this.disposed) return
        if (this.pending >= this.maxPending) {
            this.overflowed = true
        } else {
            this.pending += 1
        }
        this.wake()
    }

    consume(): { readonly pending: number; readonly overflow: boolean } {
        const state = { pending: this.pending, overflow: this.overflowed }
        this.pending = 0
        this.overflowed = false
        return state
    }

    wait(): Promise<void> {
        if (this.disposed || this.pending > 0 || this.overflowed) {
            return Promise.resolve()
        }
        return new Promise((resolve) => {
            this.waiters.push(resolve)
        })
    }

    dispose(): void {
        if (this.disposed) return
        this.disposed = true
        this.wake()
    }

    private wake(): void {
        while (this.waiters.length > 0) {
            const resolve = this.waiters.shift()
            resolve?.()
        }
    }
}
