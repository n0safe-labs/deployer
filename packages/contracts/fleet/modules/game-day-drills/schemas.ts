import z from 'zod/v4'

/**
 * I06 F4 — safe-fault game day drills.
 *
 * A drill runs a bounded, reversible fault plan only after its preconditions
 * pass; refusals and conflicts name the dependency and manual runbook path,
 * never a fake success. Tenant and actor identity are derived from the
 * authenticated request context, never accepted from the input.
 */

export const SAFE_FAULT_RUNBOOK_PATH =
    'docs/feature-wave/I06-integration.md#safe-fault-game-day-drills'
export const SAFE_FAULT_MAX_PLAN_ITEMS = 10
export const SAFE_FAULT_DEFAULT_OBSERVATION_MS = 30_000
export const SAFE_FAULT_DEFAULT_MAX_BACKUP_AGE_MS = 86_400_000

export const safeFaultDrillKindSchema = z.enum([
    'stop_replica',
    'kill_pg_task',
    'drop_wireguard',
    'block_api_door',
])
export type SafeFaultDrillKind = z.output<typeof safeFaultDrillKindSchema>

export const safeFaultDrillStatusSchema = z.enum([
    'planned',
    'running',
    'observing',
    'reverting',
    'completed',
    'aborted',
    'failed',
    'revert_failed',
    'blocked',
])
export type SafeFaultDrillStatus = z.output<typeof safeFaultDrillStatusSchema>

export const safeFaultDrillInjectionStatusSchema = z.enum([
    'planned',
    'injected',
    'reverted',
    'revert_failed',
    'failed',
])
export type SafeFaultDrillInjectionStatus = z.output<
    typeof safeFaultDrillInjectionStatusSchema
>

export const safeFaultDrillOutcomeSchema = z.enum([
    'completed',
    'aborted',
    'failed',
    'revert_failed',
])
export type SafeFaultDrillOutcome = z.output<typeof safeFaultDrillOutcomeSchema>

export const safeFaultDrillCatalogueEntrySchema = z.object({
    kind: safeFaultDrillKindSchema,
    label: z.string().min(1),
    description: z.string().min(1),
    reversible: z.literal(true),
    targetKind: z.string().min(1),
    requires: z.array(z.string().min(1)),
})
export type SafeFaultDrillCatalogueEntry = z.output<
    typeof safeFaultDrillCatalogueEntrySchema
>

export const safeFaultDrillPlanItemSchema = z
    .object({
        kind: safeFaultDrillKindSchema,
        target: z.record(z.string(), z.unknown()),
    })
    .strict()
export type SafeFaultDrillPlanItem = z.output<
    typeof safeFaultDrillPlanItemSchema
>

export const safeFaultDrillCreateInputSchema = z
    .object({
        scenario: z.string().trim().min(1).max(500),
        blastCap: z.number().int().min(1).max(20),
        observationMs: z
            .number()
            .int()
            .min(0)
            .default(SAFE_FAULT_DEFAULT_OBSERVATION_MS),
        maxBackupAgeMs: z
            .number()
            .int()
            .positive()
            .default(SAFE_FAULT_DEFAULT_MAX_BACKUP_AGE_MS),
        faults: z
            .array(safeFaultDrillPlanItemSchema)
            .min(1)
            .max(SAFE_FAULT_MAX_PLAN_ITEMS),
    })
    .strict()
export type SafeFaultDrillCreateInput = z.output<
    typeof safeFaultDrillCreateInputSchema
>

export const safeFaultDrillActionInputSchema = z
    .object({
        drillId: z.uuid(),
    })
    .strict()
export type SafeFaultDrillActionInput = z.output<
    typeof safeFaultDrillActionInputSchema
>

export const safeFaultDrillGetQuerySchema = z.object({
    drillId: z.uuid(),
})
export type SafeFaultDrillGetQuery = z.output<
    typeof safeFaultDrillGetQuerySchema
>

export const safeFaultDrillListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type SafeFaultDrillListQuery = z.output<
    typeof safeFaultDrillListQuerySchema
>

export const safeFaultDrillInjectionSchema = z.object({
    id: z.string().min(1),
    sequence: z.number().int().nonnegative(),
    kind: safeFaultDrillKindSchema,
    target: z.record(z.string(), z.unknown()),
    status: safeFaultDrillInjectionStatusSchema,
    injectedAt: z.string().nullable(),
    revertedAt: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
})
export type SafeFaultDrillInjection = z.output<
    typeof safeFaultDrillInjectionSchema
>

export const safeFaultDrillTimelineEventSchema = z.object({
    id: z.string().min(1),
    sequence: z.number().int().nonnegative(),
    at: z.string(),
    kind: z.string().min(1),
    faultId: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
})
export type SafeFaultDrillTimelineEvent = z.output<
    typeof safeFaultDrillTimelineEventSchema
>

export const safeFaultDrillMetricsSchema = z.object({
    injectionMs: z.number().int().nonnegative(),
    observationMs: z.number().int().nonnegative(),
    recoveryMs: z.number().int().nonnegative(),
    rtoMs: z.number().int().nonnegative(),
})
export type SafeFaultDrillMetrics = z.output<typeof safeFaultDrillMetricsSchema>

export const safeFaultDrillRefusalSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
})
export type SafeFaultDrillRefusal = z.output<typeof safeFaultDrillRefusalSchema>

export const safeFaultDrillFailureSchema = z.object({
    code: z.string().min(1),
    reason: z.string().min(1),
})
export type SafeFaultDrillFailure = z.output<typeof safeFaultDrillFailureSchema>

export const safeFaultDrillRecoveryCheckSchema = z.object({
    faultId: z.string().nullable(),
    sequence: z.number().int().nonnegative(),
    kind: safeFaultDrillKindSchema,
    target: z.record(z.string(), z.unknown()),
    status: safeFaultDrillInjectionStatusSchema,
    injectedAt: z.string().nullable(),
    revertedAt: z.string().nullable(),
    recovered: z.boolean(),
    detail: z.string().nullable(),
})
export type SafeFaultDrillRecoveryCheck = z.output<
    typeof safeFaultDrillRecoveryCheckSchema
>

export const safeFaultDrillReportSchema = z.object({
    drillId: z.string().min(1),
    scenario: z.string(),
    outcome: safeFaultDrillOutcomeSchema,
    generatedAt: z.string(),
    faults: z.array(safeFaultDrillInjectionSchema),
    timelineEvents: z.array(safeFaultDrillTimelineEventSchema),
    injectionMs: z.number().int().nonnegative(),
    observationMs: z.number().int().nonnegative(),
    recoveryMs: z.number().int().nonnegative(),
    rtoMs: z.number().int().nonnegative(),
    recoveryChecks: z.array(safeFaultDrillRecoveryCheckSchema),
})
export type SafeFaultDrillReport = z.output<typeof safeFaultDrillReportSchema>

export const safeFaultDrillSchema = z.object({
    id: z.string().min(1),
    scenario: z.string(),
    status: safeFaultDrillStatusSchema,
    blastCap: z.number().int().positive(),
    observationMs: z.number().int().nonnegative(),
    maxBackupAgeMs: z.number().int().nonnegative(),
    faultPlan: z.array(safeFaultDrillPlanItemSchema),
    preconditions: z.record(z.string(), z.unknown()),
    abortRequestedAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    metrics: safeFaultDrillMetricsSchema.nullable(),
    rtoReport: safeFaultDrillReportSchema.nullable(),
    refusal: safeFaultDrillRefusalSchema.nullable(),
    failure: safeFaultDrillFailureSchema.nullable(),
    rowVersion: z.number().int().positive(),
    createdBy: z.string().min(1),
    updatedBy: z.string().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
    faults: z.array(safeFaultDrillInjectionSchema),
    timeline: z.array(safeFaultDrillTimelineEventSchema),
})
export type SafeFaultDrill = z.output<typeof safeFaultDrillSchema>

export const SAFE_FAULT_REFUSED_CODE = 'SAFE_FAULT_REFUSED'
export const SAFE_FAULT_REFUSED_STATUS = 424

export const safeFaultRefusedPayloadSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
    drillId: z.uuid().nullable().optional(),
})
export type SafeFaultRefusedPayload = z.infer<
    typeof safeFaultRefusedPayloadSchema
>

export const SAFE_FAULT_CONFLICT_CODE = 'SAFE_FAULT_CONFLICT'
export const SAFE_FAULT_CONFLICT_STATUS = 409

export const safeFaultConflictPayloadSchema = z.object({
    code: z.string().min(1),
    reason: z.string().min(1),
    existingStatus: safeFaultDrillStatusSchema.nullable().optional(),
})
export type SafeFaultConflictPayload = z.infer<
    typeof safeFaultConflictPayloadSchema
>
