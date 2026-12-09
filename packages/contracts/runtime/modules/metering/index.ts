import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Runtime resource metering — the raw material for the BFF's usage and quota
 * screens.
 *
 * The rows are exact averages over a bucket, not projected estimates: CPU is
 * core-seconds consumed, memory is byte-seconds of the working set, and the
 * network/block columns are counter deltas. `sampleCount` says how many
 * observations produced the bucket; a bucket with no measurement is absent
 * rather than a row of zeroes.
 */
export const meteringRangeSchema = z.enum(['7d', '30d', '90d'])
export type MeteringRange = z.output<typeof meteringRangeSchema>

/**
 * The `app_config` key the registry blob GC appends its cumulative reclaimed
 * bytes to. One key, so metering and the GC agree without a new table.
 */
export const REGISTRY_GC_RECLAIM_KEY = 'registry.gc.reclaim'

export const meteringResolutionSchema = z.enum(['hour', 'day'])
export type MeteringResolution = z.output<typeof meteringResolutionSchema>

export const meteringBucketSchema = z.object({
    resolution: meteringResolutionSchema,
    bucketStart: z.string(),
    bucketEnd: z.string(),
    projectId: z.uuid(),
    projectName: z.string().nullable(),
    serviceId: z.uuid(),
    serviceName: z.string().nullable(),
    environment: z.string(),
    /** CPU nanoseconds consumed, expressed as core-seconds. */
    cpuCoreSeconds: z.number().nonnegative(),
    /** Working-set bytes integrated over the bucket. */
    memoryByteSeconds: z.number().nonnegative(),
    networkRxBytes: z.number().nonnegative(),
    networkTxBytes: z.number().nonnegative(),
    blockReadBytes: z.number().nonnegative(),
    blockWriteBytes: z.number().nonnegative(),
    runningReplicasMax: z.number().int().nonnegative(),
    sampleCount: z.number().int().nonnegative(),
    storageBytesMax: z.number().nonnegative().nullable(),
})
export type MeteringBucket = z.output<typeof meteringBucketSchema>

export const meteringTotalsSchema = z.object({
    cpuHours: z.number().nonnegative(),
    memoryGibHours: z.number().nonnegative(),
    /** Outbound network bytes (container network `tx`). */
    egressBytes: z.number().nonnegative(),
    /** Latest measured storage per service/environment, summed. Null when unmeasured. */
    storageBytes: z.number().nonnegative().nullable(),
    /** Running containers in the latest bucket per service/environment, summed. */
    runningReplicas: z.number().int().nonnegative().nullable(),
    /**
     * Bytes the registry blob GC has reclaimed, cumulative. Zero means no run
     * has recorded a reclaim yet, which is a measured zero (the GC ran and
     * removed nothing), not "not reported".
     */
    reclaimedBytes: z.number().nonnegative(),
})
export type MeteringTotals = z.output<typeof meteringTotalsSchema>

export const meteringReadOutputSchema = z.object({
    range: meteringRangeSchema,
    resolution: meteringResolutionSchema,
    buckets: z.array(meteringBucketSchema),
    totals: meteringTotalsSchema,
    /** Samples folded into the window; 0 means no source answered, not zero usage. */
    sampleCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type MeteringReadOutput = z.output<typeof meteringReadOutputSchema>

export const meteringReadQuerySchema = z.object({
    range: meteringRangeSchema.default('30d'),
    projectId: z.uuid().optional(),
})
export type MeteringReadQuery = z.output<typeof meteringReadQuerySchema>

const meteringOps = standard.zod(meteringReadOutputSchema, 'metering')

export const meteringReadContract = meteringOps
    .list()
    .path('/metering')
    .input((b) => b.query(meteringReadQuerySchema))
    .output(meteringReadOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meteringContract = oc.router({
    get: meteringReadContract,
})
