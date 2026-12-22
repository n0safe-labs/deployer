import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    ACCESS_LOG_FEATURE,
    ACCESS_LOG_FEATURE_SCOPES,
    ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS,
    ACCESS_LOG_READ_SCOPE,
} from './registry'

export const ACCESS_LOG_WINDOWS = ['1h', '6h', '24h', '7d'] as const
export const accessLogWindowSchema = z.enum(ACCESS_LOG_WINDOWS)
export type AccessLogWindow = z.infer<typeof accessLogWindowSchema>

export const ACCESS_LOG_SOURCES = [
    'traefik',
    'docker',
    'kubernetes',
    'nomad',
] as const
export const accessLogSourceSchema = z.enum(ACCESS_LOG_SOURCES)
export type AccessLogSource = z.infer<typeof accessLogSourceSchema>

export const accessLogSourceFilterSchema = z.enum([
    'all',
    ...ACCESS_LOG_SOURCES,
])
export type AccessLogSourceFilter = z.infer<typeof accessLogSourceFilterSchema>

export const ACCESS_LOG_SOURCE_STATUSES = [
    'available',
    'unavailable',
    'refused',
    'not_checked',
] as const
export const accessLogSourceStatusSchema = z.enum(ACCESS_LOG_SOURCE_STATUSES)
export type AccessLogSourceStatus = z.infer<typeof accessLogSourceStatusSchema>

export const accessLogSourceInfoSchema = z.object({
    source: accessLogSourceSchema,
    available: z.boolean(),
    status: accessLogSourceStatusSchema,
    eventCount: z.number().int().nonnegative().optional(),
    dependency: z.string().optional(),
    manualPath: z.string().optional(),
    reason: z.string().optional(),
})
export type AccessLogSourceInfo = z.infer<typeof accessLogSourceInfoSchema>

export const accessLogSourcesResponseSchema = z.object({
    sources: z.array(accessLogSourceInfoSchema),
    generatedAt: z.iso.datetime(),
})
export type AccessLogSourcesResponse = z.infer<
    typeof accessLogSourcesResponseSchema
>

export const ACCESS_LOG_WINDOW_MS: Readonly<Record<AccessLogWindow, number>> = {
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
}

export const ACCESS_LOG_MAX_WINDOW_MS = ACCESS_LOG_WINDOW_MS['7d']
export const ACCESS_LOG_MAX_SAMPLE = 5_000
export const ACCESS_LOG_MAX_PAGE_SIZE = 200
export const ACCESS_LOG_CURSOR_TTL_SECONDS = 900

export const accessLogStatusClassSchema = z.enum([
    '1xx',
    '2xx',
    '3xx',
    '4xx',
    '5xx',
])
export type AccessLogStatusClass = z.infer<typeof accessLogStatusClassSchema>

export const accessLogQuerySchema = z.object({
    window: accessLogWindowSchema.default('1h'),
    /** Exact hostname or leading wildcard (`*.example.com`); validated by the service. */
    hostname: z.string().min(1).max(253).optional(),
    source: accessLogSourceFilterSchema.default('all'),
    cursor: z.string().min(1).max(1_024).optional(),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(ACCESS_LOG_MAX_PAGE_SIZE)
        .default(100),
})
export type AccessLogQuery = z.infer<typeof accessLogQuerySchema>

export const accessLogStatusCountsSchema = z.object({
    '1xx': z.number().int().nonnegative(),
    '2xx': z.number().int().nonnegative(),
    '3xx': z.number().int().nonnegative(),
    '4xx': z.number().int().nonnegative(),
    '5xx': z.number().int().nonnegative(),
})

export const accessLogHostCountSchema = z.object({
    hostname: z.string(),
    requests: z.number().int().nonnegative(),
})

export const accessLogPathCountSchema = z.object({
    path: z.string(),
    requests: z.number().int().nonnegative(),
})

export const accessLogLatencyBucketSchema = z.object({
    label: z.string(),
    count: z.number().int().nonnegative(),
})

export const accessLogLatencySchema = z.object({
    count: z.number().int().nonnegative(),
    avgMs: z.number().nonnegative().nullable(),
    p50Ms: z.number().nonnegative().nullable(),
    p95Ms: z.number().nonnegative().nullable(),
    maxMs: z.number().nonnegative().nullable(),
    buckets: z.array(accessLogLatencyBucketSchema),
})

export const accessLogEventSchema = z.object({
    id: z.string(),
    occurredAt: z.iso.datetime(),
    method: z.string(),
    hostname: z.string(),
    /** Redacted path only: query strings, fragments and credential-shaped segments removed. */
    path: z.string(),
    status: z.number().int(),
    statusClass: accessLogStatusClassSchema,
    durationMs: z.number().int().nullable(),
    bytes: z.number().int().nullable(),
})
export type AccessLogEvent = z.infer<typeof accessLogEventSchema>

export const accessLogResponseSchema = z.object({
    serviceId: z.string(),
    window: accessLogWindowSchema,
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    generatedAt: z.iso.datetime(),
    totalRequests: z.number().int().nonnegative(),
    sampleCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    nextCursor: z.string().nullable(),
    statusClasses: accessLogStatusCountsSchema,
    hostnames: z.array(accessLogHostCountSchema),
    paths: z.array(accessLogPathCountSchema),
    latency: accessLogLatencySchema,
    events: z.array(accessLogEventSchema),
    /** Additive source availability report; optional for older G05 fixtures. */
    sources: z.array(accessLogSourceInfoSchema).optional(),
})
export type AccessLogResponse = z.infer<typeof accessLogResponseSchema>

/** Workload-facing runtime door: query own service's access-log aggregates. */
export const runtimeAccessLogContract = standard
    .zod(accessLogResponseSchema, 'runtimeAccessLog')
    .list()
    .path('/v1/access-log')
    .input((b) => b.query(accessLogQuerySchema))
    .output(accessLogResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** Own-service access-log source availability (honest dependency/refusal report). */
export const runtimeAccessLogSourcesContract = standard
    .zod(accessLogSourcesResponseSchema, 'runtimeAccessLogSources')
    .list()
    .path('/v1/access-log/sources')
    .input(z.object({}))
    .output(accessLogSourcesResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeAccessLogRouterContract = oc.router({
    query: runtimeAccessLogContract,
    sources: runtimeAccessLogSourcesContract,
})

/** Domain-app route on runtime-tier (called by the node-agent gateway). */
export const runtimeDomainAppAccessLogContract = standard
    .zod(accessLogResponseSchema, 'domainAppAccessLog')
    .list()
    .path('/app/v1/runtime/access-log')
    .input((b) => b.query(accessLogQuerySchema))
    .output(accessLogResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
