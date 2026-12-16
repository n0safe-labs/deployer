import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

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
})

export type RuntimeMetricsContract = typeof runtimeMetricsContract
