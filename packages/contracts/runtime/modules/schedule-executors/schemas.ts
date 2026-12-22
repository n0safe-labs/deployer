import z from 'zod/v4'

export const scheduleExecutorProviderSchema = z.enum(['kubernetes', 'nomad'])
export type ScheduleExecutorProvider = z.output<
    typeof scheduleExecutorProviderSchema
>

export const scheduleExecutorMappingStatusSchema = z.enum([
    'pending',
    'provisioned',
    'active',
    'suspended',
    'failed',
    'deleted',
    'unknown',
])
export type ScheduleExecutorMappingStatus = z.output<
    typeof scheduleExecutorMappingStatusSchema
>

export const scheduleExecutorOperationActionSchema = z.enum([
    'create',
    'update',
    'suspend',
    'resume',
    'trigger',
    'sync',
    'delete',
])
export type ScheduleExecutorOperationAction = z.output<
    typeof scheduleExecutorOperationActionSchema
>

export const scheduleExecutorOperationStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
    'refused',
])
export type ScheduleExecutorOperationStatus = z.output<
    typeof scheduleExecutorOperationStatusSchema
>

export const scheduleExecutorRefusalCodeSchema = z.enum([
    'cron_invalid',
    'interval_unsupported',
    'name_invalid',
    'namespace_invalid',
    'namespace_not_allowed',
    'placement_mismatch',
    'multi_step_unsupported',
    'mapping_missing',
    'mapping_scope_mismatch',
    'ownership_conflict',
    'source_unavailable',
    'workload_unavailable',
    'service_draft',
    'invalid_config',
])
export type ScheduleExecutorRefusalCode = z.output<
    typeof scheduleExecutorRefusalCodeSchema
>

/** Persisted schedule <-> external resource mapping view. */
export const scheduleExecutorMappingSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    serviceId: z.uuid(),
    provider: scheduleExecutorProviderSchema,
    clusterId: z.string(),
    namespace: z.string(),
    externalUid: z.string().nullable(),
    externalName: z.string().nullable(),
    jobName: z.string(),
    datacenter: z.string(),
    status: scheduleExecutorMappingStatusSchema,
    specHash: z.string(),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    refusalCode: z.string().nullable(),
    dependency: z.string().nullable(),
    idempotencyKey: z.string().nullable(),
    rowVersion: z.number().int().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ScheduleExecutorMapping = z.output<
    typeof scheduleExecutorMappingSchema
>

/** Audit/operation ledger row; detail is redacted whitelist metadata. */
export const scheduleExecutorOperationSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    serviceId: z.uuid(),
    provider: scheduleExecutorProviderSchema,
    operation: scheduleExecutorOperationActionSchema,
    idempotencyKey: z.string(),
    requestHash: z.string(),
    status: scheduleExecutorOperationStatusSchema,
    externalUid: z.string().nullable(),
    externalName: z.string().nullable(),
    error: z.string().nullable(),
    refusalCode: z.string().nullable(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
    actorId: z.string(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ScheduleExecutorOperation = z.output<
    typeof scheduleExecutorOperationSchema
>

export const scheduleExecutorStateSchema = z.object({
    scheduleId: z.uuid(),
    mappings: z.array(scheduleExecutorMappingSchema),
    operations: z.array(scheduleExecutorOperationSchema),
    generatedAt: z.string(),
})
export type ScheduleExecutorState = z.output<typeof scheduleExecutorStateSchema>

export const scheduleExecutorMutationResultSchema = z.object({
    mapping: scheduleExecutorMappingSchema.nullable(),
    operation: scheduleExecutorOperationSchema,
})
export type ScheduleExecutorMutationResult = z.output<
    typeof scheduleExecutorMutationResultSchema
>

export const scheduleExecutorOperationListSchema = z.object({
    scheduleId: z.uuid(),
    data: z.array(scheduleExecutorOperationSchema),
})
export type ScheduleExecutorOperationList = z.output<
    typeof scheduleExecutorOperationListSchema
>

export const scheduleExecutorParamsSchema = z.object({
    scheduleId: z.uuid(),
})

export const scheduleExecutorStatusQuerySchema = z.object({
    provider: scheduleExecutorProviderSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
})

export const scheduleExecutorOperationsQuerySchema = z.object({
    provider: scheduleExecutorProviderSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
})

/**
 * External placement config. Strict: caller-supplied ownership labels,
 * namespace overrides outside the resolved cluster namespace, tenant ids or
 * credentials are rejected as unknown keys rather than trusted.
 */
export const scheduleExecutorConfigSchema = z
    .object({
        provider: scheduleExecutorProviderSchema,
        clusterId: z.string().trim().min(1).max(128).optional(),
        namespace: z.string().trim().min(1).max(128).optional(),
        datacenter: z.string().trim().min(1).max(128).optional(),
        jobName: z.string().trim().min(1).max(128).optional(),
    })
    .strict()
export type ScheduleExecutorConfig = z.output<
    typeof scheduleExecutorConfigSchema
>

const idempotencyKeySchema = z.string().trim().min(1).max(200)

export const scheduleExecutorConfigureBodySchema =
    scheduleExecutorConfigSchema.extend({
        idempotencyKey: idempotencyKeySchema,
    })
export type ScheduleExecutorConfigureBody = z.output<
    typeof scheduleExecutorConfigureBodySchema
>

export const scheduleExecutorUpdateBodySchema =
    scheduleExecutorConfigSchema.extend({
        expectedRowVersion: z.number().int().min(1),
        idempotencyKey: idempotencyKeySchema,
    })
export type ScheduleExecutorUpdateBody = z.output<
    typeof scheduleExecutorUpdateBodySchema
>

export const scheduleExecutorActionBodySchema = z
    .object({
        provider: scheduleExecutorProviderSchema,
        expectedRowVersion: z.number().int().min(1),
        idempotencyKey: idempotencyKeySchema,
    })
    .strict()
export type ScheduleExecutorActionBody = z.output<
    typeof scheduleExecutorActionBodySchema
>

export const scheduleExecutorDeleteQuerySchema = z.object({
    provider: scheduleExecutorProviderSchema,
    expectedRowVersion: z.coerce.number().int().min(1),
    idempotencyKey: idempotencyKeySchema,
})
export type ScheduleExecutorDeleteQuery = z.output<
    typeof scheduleExecutorDeleteQuerySchema
>
