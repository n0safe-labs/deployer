import { createHash } from 'node:crypto'

import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import {
    runtimeErrorContracts,
    runtimePayloadTooLargeError,
} from '../meta/protocol'

export {
    METRICS_H05_FEATURE,
    METRICS_H05_FEATURE_SCOPES,
    METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    METRICS_H05_READ_SCOPE,
    METRICS_H05_REQUIRED_SCOPE_ADDITIONS,
    METRICS_H05_WRITE_SCOPE,
} from './registry'

export const runtimeMetricRangeSchema = z.enum(['1h', '6h', '24h', '7d', '30d'])

export const runtimeMetricKindSchema = z.enum(['gauge', 'counter'])

export const runtimeMetricCatalogEntrySchema = z.object({
    name: z.string(),
    kind: runtimeMetricKindSchema,
    seriesCount: z.number().int().nonnegative(),
    oldestAt: z.iso.datetime().nullable(),
    newestAt: z.iso.datetime().nullable(),
})

export const runtimeMetricsCatalogSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    metrics: z.array(runtimeMetricCatalogEntrySchema),
    generatedAt: z.iso.datetime(),
})

export const runtimeMetricsSeriesQuerySchema = z.object({
    metric: z.string().trim().min(1).max(128),
    range: runtimeMetricRangeSchema.default('1h'),
    stepSeconds: z.coerce.number().int().min(10).max(86400).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    labels: z.string().max(2048).optional(),
})

export const runtimeMetricPointSchema = z.object({
    at: z.iso.datetime(),
    min: z.number(),
    max: z.number(),
    avg: z.number(),
    sum: z.number(),
    samples: z.number().int().nonnegative(),
})

export const runtimeMetricsSeriesSchema = z.object({
    metric: z.string(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    stepSeconds: z.number().int(),
    aggregation: z.literal('avg'),
    source: z.enum(['raw', 'rollup', 'none']),
    coverage: z.enum(['full', 'partial', 'none']),
    sampleCount: z.number().int().nonnegative(),
    points: z.array(runtimeMetricPointSchema),
    retentionFrom: z.iso.datetime().nullable(),
    generatedAt: z.iso.datetime(),
})

export const runtimeMetricsScrapeDescriptorSchema = z.object({
    enabled: z.boolean(),
    path: z.string(),
    port: z.number().int().min(0).max(65535),
    scheme: z.enum(['http', 'https']),
    intervalSeconds: z.number().positive(),
    labels: z.record(z.string(), z.string()),
})

export const runtimeMetricsScrapeSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    configured: z.literal(true),
    descriptor: runtimeMetricsScrapeDescriptorSchema,
    source: z.enum(['service', 'project', 'none']),
    generatedAt: z.iso.datetime(),
})

// ─── H05 app metric emit / stream / scrape-config ──────────────────────────

export const RUNTIME_METRIC_EMIT_MAX_POINTS = 500
export const RUNTIME_METRIC_EMIT_MAX_BYTES = 256 * 1024
export const RUNTIME_METRIC_LABEL_MAX_KEYS = 32
export const RUNTIME_METRIC_LABEL_KEY_MAX = 64
export const RUNTIME_METRIC_LABEL_VALUE_MAX = 256
export const RUNTIME_METRIC_NAME_MAX = 120
export const RUNTIME_METRIC_NAME_PATTERN = /^[a-zA-Z_:][a-zA-Z0-9_:.-]{0,119}$/
export const RUNTIME_METRIC_LABEL_KEY_PATTERN =
    /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/
export const RUNTIME_METRIC_MAX_ABS_VALUE = 1e15
export const RUNTIME_METRIC_SCRAPE_MAX_LABELS = 32
export const RUNTIME_METRIC_STREAM_CURSOR_PREFIX = 'msm_'

export const runtimeMetricLabelsSchema = z
    .record(
        z.string().regex(RUNTIME_METRIC_LABEL_KEY_PATTERN),
        z.string().max(RUNTIME_METRIC_LABEL_VALUE_MAX)
    )
    .superRefine((labels, context) => {
        if (Object.keys(labels).length > RUNTIME_METRIC_LABEL_MAX_KEYS) {
            context.addIssue({
                code: 'custom',
                message: `At most ${String(RUNTIME_METRIC_LABEL_MAX_KEYS)} labels are allowed`,
            })
        }
    })

export const runtimeMetricEmitPointSchema = z.object({
    name: z.string().regex(RUNTIME_METRIC_NAME_PATTERN),
    kind: runtimeMetricKindSchema,
    value: z
        .number()
        .min(-RUNTIME_METRIC_MAX_ABS_VALUE)
        .max(RUNTIME_METRIC_MAX_ABS_VALUE),
    labels: runtimeMetricLabelsSchema.optional(),
    at: z.iso.datetime().optional(),
})

export const runtimeMetricEmitInputSchema = z.object({
    points: z
        .array(runtimeMetricEmitPointSchema)
        .min(1)
        .max(RUNTIME_METRIC_EMIT_MAX_POINTS),
    idempotencyKey: z.string().min(1).max(200).optional(),
})

export const runtimeMetricEmitResultSchema = z.object({
    accepted: z.number().int().nonnegative(),
    duplicates: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative().optional(),
    firstAt: z.iso.datetime().optional(),
    lastAt: z.iso.datetime().optional(),
    receivedAt: z.iso.datetime(),
    sampleIds: z.array(z.string()).optional(),
})

export const runtimeMetricStreamModeSchema = z.enum(['raw', 'histogram'])

export const runtimeMetricStreamQuerySchema = z.object({
    metric: z.string().trim().min(1).max(128).optional(),
    labels: z.string().max(2048).optional(),
    after: z.string().min(1).max(512).optional(),
    tail: z.coerce.number().int().min(0).max(500).default(100),
    follow: z.coerce.boolean().default(true),
    mode: runtimeMetricStreamModeSchema.default('raw'),
    bucketSeconds: z.coerce.number().int().min(5).max(3600).optional(),
    since: z.coerce.date().optional(),
    until: z.coerce.date().optional(),
})

export const runtimeMetricStreamSampleSchema = z.object({
    id: z.string().optional(),
    metric: z.string(),
    kind: runtimeMetricKindSchema,
    value: z.number(),
    labels: z.record(z.string(), z.string()),
    at: z.iso.datetime(),
    cursor: z.string(),
})

export const runtimeMetricStreamHistogramSchema = z.object({
    bucketStart: z.iso.datetime(),
    min: z.number(),
    max: z.number(),
    avg: z.number(),
    sum: z.number(),
    count: z.number().int().nonnegative(),
})

export const runtimeMetricStreamErrorCodeSchema = z.enum([
    'metrics_stream_failed',
    'cursor_invalid',
    'backpressure',
])

export const runtimeMetricStreamEventSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('sample'),
        sample: runtimeMetricStreamSampleSchema,
        histogram: runtimeMetricStreamHistogramSchema.optional(),
        cursor: z.string(),
    }),
    z.object({
        type: z.literal('error'),
        code: runtimeMetricStreamErrorCodeSchema,
        message: z.string(),
        reason: z.string().optional(),
        retryable: z.boolean(),
        details: z.record(z.string(), z.unknown()).optional(),
    }),
    z.object({
        type: z.literal('end'),
        cursor: z.string(),
        reason: z.string(),
        at: z.iso.datetime(),
    }),
])

export const runtimeMetricScrapeSchemeSchema = z.enum(['http', 'https'])

export const runtimeMetricScrapeProviderStatusSchema = z.enum([
    'available',
    'unavailable',
    'refused',
    'not_checked',
])

export const runtimeMetricScrapeProviderSchema = z.object({
    available: z.boolean(),
    status: runtimeMetricScrapeProviderStatusSchema,
    dependency: z.string().optional(),
    manualPath: z.string().optional(),
    reason: z.string().optional(),
})

export const runtimeMetricScrapeConfigSchema = z.object({
    configured: z.boolean(),
    enabled: z.boolean(),
    path: z.string(),
    port: z.number().int().min(0).max(65535),
    scheme: runtimeMetricScrapeSchemeSchema,
    intervalSeconds: z.number().int().min(0).max(3600),
    timeoutMs: z.number().int().min(0).max(60000),
    labels: z.record(z.string(), z.string()),
    authSecretConfigured: z.boolean(),
    authSecretRefMasked: z.string().nullable(),
    version: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime().nullable(),
    source: z.enum(['runtime-app', 'none']),
    applied: z.boolean(),
    provider: runtimeMetricScrapeProviderSchema,
})

export const runtimeMetricScrapeConfigSetInputSchema = z
    .object({
        enabled: z.boolean(),
        path: z.string().min(1).max(512),
        port: z.number().int().min(1).max(65535),
        scheme: runtimeMetricScrapeSchemeSchema,
        intervalSeconds: z.number().int().min(1).max(3600),
        timeoutMs: z.number().int().min(100).max(60000),
        labels: runtimeMetricLabelsSchema.optional(),
        authSecretRef: z.string().max(512).nullable().optional(),
        expectedVersion: z.number().int().min(0).optional(),
    })
    .superRefine((value, context) => {
        const path = value.path
        if (!path.startsWith('/')) {
            context.addIssue({
                code: 'custom',
                path: ['path'],
                message: 'Scrape path must start with /',
            })
        }
        if (
            path.includes('..') ||
            /\s/.test(path) ||
            path.includes('?') ||
            path.includes('#')
        ) {
            context.addIssue({
                code: 'custom',
                path: ['path'],
                message:
                    'Scrape path must not contain .., whitespace, query or fragment',
            })
        }
    })

export const runtimeMetricScrapeConfigDeleteResultSchema = z.object({
    deleted: z.boolean(),
})

export const runtimeMetricsEmitContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/metrics/emit',
})
    .input((b) => b.body(runtimeMetricEmitInputSchema))
    .output(runtimeMetricEmitResultSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const runtimeMetricsStreamContract = standard
    .zod(runtimeMetricStreamEventSchema, 'runtimeMetricsStreamEvent')
    .list()
    .path('/v1/metrics/stream')
    .input((b) => b.query(runtimeMetricStreamQuerySchema))
    .output(eventIterator(runtimeMetricStreamEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsScrapeConfigGetContract = standard
    .zod(runtimeMetricScrapeConfigSchema, 'runtimeMetricScrapeConfig')
    .read()
    .path('/v1/metrics/scrape-config')
    .input(z.object({}))
    .output(runtimeMetricScrapeConfigSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsScrapeConfigSetContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/metrics/scrape-config',
})
    .input((b) => b.body(runtimeMetricScrapeConfigSetInputSchema))
    .output(runtimeMetricScrapeConfigSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsScrapeConfigDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/metrics/scrape-config',
})
    .input(z.object({}))
    .output(runtimeMetricScrapeConfigDeleteResultSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsCatalogContract = standard
    .zod(runtimeMetricsCatalogSchema, 'runtimeMetricsCatalog')
    .list()
    .path('/v1/metrics')
    .input(z.object({}))
    .output(runtimeMetricsCatalogSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsSeriesContract = standard
    .zod(runtimeMetricsSeriesSchema, 'runtimeMetricsSeries')
    .list()
    .path('/v1/metrics/series')
    .input((b) => b.query(runtimeMetricsSeriesQuerySchema))
    .output(runtimeMetricsSeriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsScrapeContract = standard
    .zod(runtimeMetricsScrapeSchema, 'runtimeMetricsScrape')
    .read()
    .path('/v1/metrics/scrape')
    .input(z.object({}))
    .output(runtimeMetricsScrapeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsContract = oc.router({
    catalog: runtimeMetricsCatalogContract,
    series: runtimeMetricsSeriesContract,
    scrape: runtimeMetricsScrapeContract,
    emit: runtimeMetricsEmitContract,
    stream: runtimeMetricsStreamContract,
    scrapeConfig: {
        get: runtimeMetricsScrapeConfigGetContract,
        set: runtimeMetricsScrapeConfigSetContract,
        delete: runtimeMetricsScrapeConfigDeleteContract,
    },
})

export type RuntimeMetricsContract = typeof runtimeMetricsContract

export type RuntimeMetricEmitPoint = z.infer<
    typeof runtimeMetricEmitPointSchema
>
export type RuntimeMetricEmitInput = z.infer<
    typeof runtimeMetricEmitInputSchema
>
export type RuntimeMetricEmitResult = z.infer<
    typeof runtimeMetricEmitResultSchema
>
export type RuntimeMetricStreamQuery = z.infer<
    typeof runtimeMetricStreamQuerySchema
>
export type RuntimeMetricStreamSample = z.infer<
    typeof runtimeMetricStreamSampleSchema
>
export type RuntimeMetricStreamHistogram = z.infer<
    typeof runtimeMetricStreamHistogramSchema
>
export type RuntimeMetricStreamErrorCode = z.infer<
    typeof runtimeMetricStreamErrorCodeSchema
>
export type RuntimeMetricStreamEvent = z.infer<
    typeof runtimeMetricStreamEventSchema
>
export type RuntimeMetricScrapeScheme = z.infer<
    typeof runtimeMetricScrapeSchemeSchema
>
export type RuntimeMetricScrapeProviderStatus = z.infer<
    typeof runtimeMetricScrapeProviderStatusSchema
>
export type RuntimeMetricScrapeProvider = z.infer<
    typeof runtimeMetricScrapeProviderSchema
>
export type RuntimeMetricScrapeConfig = z.infer<
    typeof runtimeMetricScrapeConfigSchema
>
export type RuntimeMetricScrapeConfigSetInput = z.infer<
    typeof runtimeMetricScrapeConfigSetInputSchema
>
export type RuntimeMetricScrapeConfigDeleteResult = z.infer<
    typeof runtimeMetricScrapeConfigDeleteResultSchema
>
export function encodeRuntimeMetricCursor(input: {
    readonly at: string | Date
    readonly id: string
}): string {
    const date = input.at instanceof Date ? input.at : new Date(input.at)
    if (!Number.isFinite(date.getTime()) || input.id === '') {
        throw new TypeError('Invalid runtime metric cursor input')
    }
    return `${RUNTIME_METRIC_STREAM_CURSOR_PREFIX}${Buffer.from(
        JSON.stringify([date.toISOString(), input.id]),
        'utf8'
    ).toString('base64url')}`
}

export function decodeRuntimeMetricCursor(
    raw: string
): { readonly at: string; readonly atMs: number; readonly id: string } | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith(RUNTIME_METRIC_STREAM_CURSOR_PREFIX) ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice(RUNTIME_METRIC_STREAM_CURSOR_PREFIX.length)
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
    if (Number.isNaN(atMs)) return null
    return { at: new Date(atMs).toISOString(), atMs, id: parsed[1] }
}

export function runtimeMetricSeriesKey(input: {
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
