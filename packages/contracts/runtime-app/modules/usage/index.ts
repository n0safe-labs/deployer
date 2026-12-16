import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_USAGE_QUOTA_DEFAULTS = {
    source: 'runtime_defaults' as const,
    requestWindowMs: 60_000,
    requestMax: 120,
    mutationWindowMs: 60_000,
    mutationMax: 30,
    maxConcurrency: 8,
    maxStreams: 2,
} as const

export const runtimeUsageRangeSchema = z.enum(['1h', '24h', '7d', '30d'])

export const RUNTIME_USAGE_BUCKET_SECONDS = 60

export const runtimeUsageBucketSchema = z.object({
    bucketStart: z.iso.datetime(),
    requests: z.number().int().nonnegative(),
    mutations: z.number().int().nonnegative(),
    streamOpens: z.number().int().nonnegative(),
    rateLimitRefusals: z.number().int().nonnegative(),
    bytesIn: z.number().int().nonnegative(),
    bytesOut: z.number().int().nonnegative(),
    sampleCount: z.number().int().nonnegative(),
})

export const runtimeUsageTotalsSchema = z.object({
    requests: z.number().int().nonnegative(),
    mutations: z.number().int().nonnegative(),
    streamOpens: z.number().int().nonnegative(),
    rateLimitRefusals: z.number().int().nonnegative(),
    bytesIn: z.number().int().nonnegative(),
    bytesOut: z.number().int().nonnegative(),
    sampleCount: z.number().int().nonnegative(),
})

export const runtimeUsageReadSchema = z.object({
    range: runtimeUsageRangeSchema,
    bucketSeconds: z.literal(RUNTIME_USAGE_BUCKET_SECONDS),
    series: z.array(runtimeUsageBucketSchema),
    totals: runtimeUsageTotalsSchema.nullable(),
    sampleCount: z.number().int().nonnegative(),
    generatedAt: z.iso.datetime(),
})

export const runtimeUsageQuotaSchema = z.object({
    source: z.literal('runtime_defaults'),
    requestWindowMs: z.number().int().positive(),
    requestMax: z.number().int().positive(),
    mutationWindowMs: z.number().int().positive(),
    mutationMax: z.number().int().positive(),
    maxConcurrency: z.number().int().positive(),
    maxStreams: z.number().int().positive(),
    used: z.object({
        requests: z.number().int().nonnegative().nullable(),
        mutations: z.number().int().nonnegative().nullable(),
    }),
    remaining: z.object({
        requests: z.number().int().nonnegative().nullable(),
        mutations: z.number().int().nonnegative().nullable(),
    }),
})

export const runtimeUsageSchema = runtimeUsageReadSchema.extend({
    quota: runtimeUsageQuotaSchema,
})

export const runtimeUsageQuerySchema = z.object({
    range: runtimeUsageRangeSchema.default('24h'),
})

export const runtimeUsageRecordSampleSchema = z.object({
    sampleKey: z.string().min(1).max(128),
    procedure: z.string().max(128).default(''),
    bucketStart: z.iso.datetime(),
    requests: z.number().int().nonnegative(),
    mutations: z.number().int().nonnegative(),
    streamOpens: z.number().int().nonnegative(),
    rateLimitRefusals: z.number().int().nonnegative(),
    bytesIn: z.number().int().nonnegative(),
    bytesOut: z.number().int().nonnegative(),
})

export const runtimeUsageRecordInputSchema = z.object({
    samples: z.array(runtimeUsageRecordSampleSchema).min(1).max(500),
})

export const runtimeUsageRecordResultSchema = z.object({
    recorded: z.number().int().nonnegative(),
})

export const runtimeUsageGetContract = standard
    .zod(runtimeUsageSchema, 'runtimeUsage')
    .list()
    .path('/v1/usage')
    .input((b) => b.query(runtimeUsageQuerySchema))
    .output(runtimeUsageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeUsageContract = oc.router({
    get: runtimeUsageGetContract,
})

export type RuntimeUsageContract = typeof runtimeUsageContract
