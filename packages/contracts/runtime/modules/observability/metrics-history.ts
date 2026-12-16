import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One service metric bucket, aggregated from real samples/rollups only. */
export const serviceMetricHistoryBucketSchema = z.object({
    at: z.string(),
    min: z.number(),
    max: z.number(),
    avg: z.number(),
    sum: z.number(),
    samples: z.number().int().positive(),
})
export type ServiceMetricHistoryBucket = z.output<
    typeof serviceMetricHistoryBucketSchema
>

export const serviceMetricHistoryQuerySchema = z.object({
    organizationId: z.string().trim().min(1).max(200),
    serviceId: z.uuid(),
    projectId: z.uuid().optional(),
    environment: z.string().trim().min(1).max(100).optional(),
    metric: z.string().trim().min(1).max(200).optional(),
    from: z.coerce.date(),
    to: z.coerce.date(),
    stepSeconds: z.coerce.number().int().min(60).max(86_400).default(300),
    limit: z.coerce.number().int().min(1).max(2_000).default(1_000),
})
export type ServiceMetricHistoryQuery = z.output<
    typeof serviceMetricHistoryQuerySchema
>

export const serviceMetricHistorySchema = z.object({
    organizationId: z.string(),
    serviceId: z.uuid(),
    projectId: z.uuid().nullable(),
    environment: z.string().nullable(),
    metric: z.string().nullable(),
    source: z.enum(['rollup', 'raw', 'none']),
    /** An empty range is no_data, never a synthesized zero series. */
    status: z.enum(['available', 'no_data']),
    buckets: z.array(serviceMetricHistoryBucketSchema),
    from: z.string(),
    to: z.string(),
    stepSeconds: z.number().int().positive(),
    retentionFrom: z.string().nullable(),
    generatedAt: z.string(),
})
export type ServiceMetricHistory = z.output<typeof serviceMetricHistorySchema>

const historyOps = standard.zod(
    serviceMetricHistorySchema,
    'serviceMetricHistory'
)

export const serviceMetricHistoryContract = historyOps
    .list()
    .path('/observability/metrics-history')
    .summary('Read persisted per-service metric history')
    .input((b) => b.query(serviceMetricHistoryQuerySchema))
    .output(serviceMetricHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceMetricHistoryRouter = oc
    .meta(openapi({ tags: ['Observability'] }))
    .router({ history: serviceMetricHistoryContract })

export type ServiceMetricHistoryContract = typeof serviceMetricHistoryRouter
