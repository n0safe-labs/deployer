import z from 'zod/v4'

/**
 * H09 F1 — multi-region failover execution and game-day drills.
 *
 * Every answer carries persisted state: an execution is `refused` or `partial`
 * when it did not complete cleanly, and a drill always says `simulation: true`.
 * Refusals name the missing capability/dependency and the manual runbook path;
 * they are never rendered as success.
 */

export const FAILOVER_RUNBOOK_PATH = 'docs/feature-wave/B05-dr-runbook.md'
export const DNS_SWITCH_DEPENDENCY = 'global-dns-switch'
export const DNS_SWITCH_UNAVAILABLE_CODE = 'dns_switch_unavailable'
export const DNS_SWITCH_MANUAL_PATH =
    'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual): verify the target data replica is current (replication lag within the plan limit), drain/stop writers in the source region, promote the target (Postgres PITR/promotion or replica promotion, Redis AOF), re-point global DNS/ingress to the target manually, verify the service health checks from outside the region, then record the outcome with recordRegionFailoverDecision({ status: "executed" }) or status: "failed" with the operator reason.'

export const failoverExecutionModeSchema = z.enum(['live', 'drill'])
export type FailoverExecutionMode = z.output<typeof failoverExecutionModeSchema>

export const failoverExecutionStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'partial',
    'failed',
    'rolled_back',
    'rollback_failed',
    'refused',
])
export type FailoverExecutionStatus = z.output<
    typeof failoverExecutionStatusSchema
>

export const failoverPreflightStatusSchema = z.enum([
    'pending',
    'passed',
    'refused',
])
export type FailoverPreflightStatus = z.output<
    typeof failoverPreflightStatusSchema
>

export const failoverStepKindSchema = z.enum([
    'preflight',
    'execution',
    'compensation',
])
export type FailoverStepKind = z.output<typeof failoverStepKindSchema>

export const failoverStepStatusSchema = z.enum([
    'pending',
    'running',
    'passed',
    'failed',
    'blocked',
    'simulated',
    'succeeded',
    'skipped',
    'compensated',
    'compensation_failed',
])
export type FailoverStepStatus = z.output<typeof failoverStepStatusSchema>

export const failoverPreflightStepStatusSchema = z.enum([
    'passed',
    'failed',
    'blocked',
    'simulated',
])
export type FailoverPreflightStepStatus = z.output<
    typeof failoverPreflightStepStatusSchema
>

export const failoverDrillStatusSchema = z.enum([
    'planned',
    'running',
    'completed',
    'blocked',
    'failed',
])
export type FailoverDrillStatus = z.output<typeof failoverDrillStatusSchema>

export const failoverRefusalSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
})
export type FailoverRefusal = z.output<typeof failoverRefusalSchema>

export const failoverPreflightStepSchema = z.object({
    key: z.string().min(1),
    status: failoverPreflightStepStatusSchema,
    detail: z.string(),
    dependency: z.string().nullable(),
    refusal: failoverRefusalSchema.nullable(),
})
export type FailoverPreflightStep = z.output<typeof failoverPreflightStepSchema>

export const failoverPreflightSchema = z.object({
    status: z.enum(['passed', 'refused']),
    checkedAt: z.string(),
    steps: z.array(failoverPreflightStepSchema),
    refusal: failoverRefusalSchema.nullable(),
})
export type FailoverPreflight = z.output<typeof failoverPreflightSchema>

export const failoverStepSchema = z.object({
    id: z.string(),
    executionId: z.string(),
    stepKey: z.string(),
    kind: failoverStepKindSchema,
    sequence: z.number().int().nonnegative(),
    status: failoverStepStatusSchema,
    dependency: z.string().nullable(),
    idempotencyKey: z.string(),
    attempts: z.number().int().nonnegative(),
    simulation: z.boolean(),
    detail: z.string(),
    output: z.record(z.string(), z.unknown()),
    refusal: failoverRefusalSchema.nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type FailoverStep = z.output<typeof failoverStepSchema>

export const failoverExecutionSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    fromRegion: z.string(),
    toRegion: z.string(),
    mode: failoverExecutionModeSchema,
    status: failoverExecutionStatusSchema,
    simulation: z.boolean(),
    idempotencyKey: z.string(),
    plan: z.record(z.string(), z.unknown()),
    preflight: failoverPreflightSchema.nullable(),
    preflightStatus: failoverPreflightStatusSchema,
    refusal: failoverRefusalSchema.nullable(),
    checkpoint: z.record(z.string(), z.unknown()),
    rowVersion: z.number().int().positive(),
    createdBy: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    steps: z.array(failoverStepSchema),
})
export type FailoverExecution = z.output<typeof failoverExecutionSchema>

export const failoverExecutionListQuerySchema = z.object({
    environmentId: z.uuid().optional(),
    mode: failoverExecutionModeSchema.optional(),
    status: failoverExecutionStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type FailoverExecutionListQuery = z.output<
    typeof failoverExecutionListQuerySchema
>

export const failoverExecutionGetQuerySchema = z.object({
    executionId: z.uuid(),
})
export type FailoverExecutionGetQuery = z.output<
    typeof failoverExecutionGetQuerySchema
>

export const createFailoverExecutionInputSchema = z
    .object({
        environmentId: z.uuid().nullable().optional(),
        projectId: z.uuid().nullable().optional(),
        fromRegion: z.string().trim().min(1).max(120),
        toRegion: z.string().trim().min(1).max(120),
        mode: failoverExecutionModeSchema.optional(),
        maxReplicationLagSeconds: z
            .number()
            .int()
            .min(0)
            .max(86_400)
            .optional(),
        idempotencyKey: z.string().trim().min(1).max(200),
    })
    .strict()
export type CreateFailoverExecutionInput = z.output<
    typeof createFailoverExecutionInputSchema
>

export const failoverExecutionActionInputSchema = z
    .object({
        executionId: z.uuid(),
        idempotencyKey: z.string().trim().min(1).max(200),
    })
    .strict()
export type FailoverExecutionActionInput = z.output<
    typeof failoverExecutionActionInputSchema
>

export const failoverDrillSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    scenario: z.string(),
    simulation: z.literal(true),
    fromRegion: z.string(),
    toRegion: z.string(),
    status: failoverDrillStatusSchema,
    checklist: z.array(z.string()),
    notes: z.string(),
    results: z.record(z.string(), z.unknown()),
    executionId: z.string().nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type FailoverDrill = z.output<typeof failoverDrillSchema>

export const failoverDrillListQuerySchema = z.object({
    environmentId: z.uuid().optional(),
    status: failoverDrillStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type FailoverDrillListQuery = z.output<
    typeof failoverDrillListQuerySchema
>

export const failoverDrillGetQuerySchema = z.object({
    drillId: z.uuid(),
})
export type FailoverDrillGetQuery = z.output<typeof failoverDrillGetQuerySchema>

export const createFailoverDrillInputSchema = z
    .object({
        environmentId: z.uuid().nullable().optional(),
        projectId: z.uuid().nullable().optional(),
        scenario: z.string().trim().min(1).max(500),
        fromRegion: z.string().trim().min(1).max(120),
        toRegion: z.string().trim().min(1).max(120),
        checklist: z
            .array(z.string().trim().min(1).max(200))
            .max(50)
            .optional(),
        notes: z.string().max(4000).optional(),
        idempotencyKey: z.string().trim().min(1).max(200),
    })
    .strict()
export type CreateFailoverDrillInput = z.output<
    typeof createFailoverDrillInputSchema
>

export const runFailoverDrillInputSchema = z
    .object({
        drillId: z.uuid(),
        idempotencyKey: z.string().trim().min(1).max(200),
    })
    .strict()
export type RunFailoverDrillInput = z.output<typeof runFailoverDrillInputSchema>

export const FAILOVER_REFUSED_CODE = 'FAILOVER_REFUSED'
export const FAILOVER_REFUSED_STATUS = 424

export const failoverRefusedPayloadSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
    executionId: z.uuid().nullable().optional(),
})
export type FailoverRefusedPayload = z.infer<
    typeof failoverRefusedPayloadSchema
>

export const FAILOVER_CONFLICT_CODE = 'FAILOVER_CONFLICT'
export const FAILOVER_CONFLICT_STATUS = 409

export const failoverConflictPayloadSchema = z.object({
    code: z.string().min(1),
    reason: z.string().min(1),
    existingExecutionId: z.uuid().nullable().optional(),
    existingDrillId: z.uuid().nullable().optional(),
})
export type FailoverConflictPayload = z.infer<
    typeof failoverConflictPayloadSchema
>
