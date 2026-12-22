import z from 'zod/v4'

export const runtimeMetricCollectorIdSchema = z.enum([
    'metric-history',
    'kubernetes-logs',
    'kubernetes-metrics',
    'nomad-logs',
    'nomad-metrics',
])

export type RuntimeMetricCollectorId = z.infer<
    typeof runtimeMetricCollectorIdSchema
>

export const runtimeMetricCollectorProviderSchema = z.enum([
    'runtime',
    'kubernetes',
    'nomad',
])

export type RuntimeMetricCollectorProvider = z.infer<
    typeof runtimeMetricCollectorProviderSchema
>

export const runtimeMetricCollectorKindSchema = z.enum([
    'history',
    'logs',
    'metrics',
])

export type RuntimeMetricCollectorKind = z.infer<
    typeof runtimeMetricCollectorKindSchema
>

export const runtimeMetricCollectorAvailabilitySchema = z.enum([
    'available',
    'unavailable',
    'refused',
    'not_checked',
])

export type RuntimeMetricCollectorAvailability = z.infer<
    typeof runtimeMetricCollectorAvailabilitySchema
>

export const runtimeMetricCollectorRunStatusSchema = z.enum([
    'succeeded',
    'partial',
    'failed',
    'skipped',
    'refused',
])

export type RuntimeMetricCollectorRunStatus = z.infer<
    typeof runtimeMetricCollectorRunStatusSchema
>

export const runtimeMetricCollectorCountsSchema = z.object({
    samples: z.number().int().nonnegative().optional(),
    rollups: z.number().int().nonnegative().optional(),
    pruned: z.number().int().nonnegative().optional(),
    logs: z.number().int().nonnegative().optional(),
    skipped: z.number().int().nonnegative().optional(),
    failed: z.number().int().nonnegative().optional(),
})

export type RuntimeMetricCollectorCounts = z.infer<
    typeof runtimeMetricCollectorCountsSchema
>

export const runtimeMetricCollectorLastRunSchema = z.object({
    status: runtimeMetricCollectorRunStatusSchema,
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable().optional(),
    counts: runtimeMetricCollectorCountsSchema.optional(),
    error: z.string().nullable().optional(),
    refusalReason: z.string().nullable().optional(),
    dependency: z.string().nullable().optional(),
})

export type RuntimeMetricCollectorLastRun = z.infer<
    typeof runtimeMetricCollectorLastRunSchema
>

export const runtimeMetricCollectorRunSchema =
    runtimeMetricCollectorLastRunSchema.extend({
        id: z.uuid().nullable(),
    })

export type RuntimeMetricCollectorRun = z.infer<
    typeof runtimeMetricCollectorRunSchema
>

export const runtimeMetricCollectorStateSchema = z.object({
    cursor: z.record(z.string(), z.unknown()).nullable().optional(),
    checkpoint: z.record(z.string(), z.unknown()).nullable().optional(),
    leaseOwner: z.string().nullable().optional(),
    leaseExpiresAt: z.iso.datetime().nullable().optional(),
    lastSuccessAt: z.iso.datetime().nullable().optional(),
    lastError: z.string().nullable().optional(),
})

export type RuntimeMetricCollectorState = z.infer<
    typeof runtimeMetricCollectorStateSchema
>

export const runtimeMetricCollectorSchema = z.object({
    id: runtimeMetricCollectorIdSchema,
    provider: runtimeMetricCollectorProviderSchema,
    kind: runtimeMetricCollectorKindSchema,
    enabled: z.boolean(),
    availability: runtimeMetricCollectorAvailabilitySchema,
    dependency: z.string().nullable().optional(),
    manualPath: z.string().nullable().optional(),
    refusalReason: z.string().nullable().optional(),
    lastRun: runtimeMetricCollectorLastRunSchema.nullable().optional(),
    state: runtimeMetricCollectorStateSchema.optional(),
})

export type RuntimeMetricCollector = z.infer<
    typeof runtimeMetricCollectorSchema
>

export const runtimeMetricCollectorsSchema = z.object({
    collectors: z.array(runtimeMetricCollectorSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeMetricCollectors = z.infer<
    typeof runtimeMetricCollectorsSchema
>

export const runtimeMetricCollectorParamsSchema = z.object({
    collectorId: runtimeMetricCollectorIdSchema,
})

export type RuntimeMetricCollectorParams = z.infer<
    typeof runtimeMetricCollectorParamsSchema
>

export const runtimeMetricCollectorRunInputSchema = z
    .object({
        at: z.iso.datetime().optional(),
    })
    .strict()

export type RuntimeMetricCollectorRunInput = z.infer<
    typeof runtimeMetricCollectorRunInputSchema
>

export const runtimeMetricCollectorRunResultSchema = z.object({
    run: runtimeMetricCollectorRunSchema,
    collector: runtimeMetricCollectorSchema,
})

export type RuntimeMetricCollectorRunResult = z.infer<
    typeof runtimeMetricCollectorRunResultSchema
>
