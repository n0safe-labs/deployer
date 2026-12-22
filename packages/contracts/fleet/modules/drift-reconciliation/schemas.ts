import z from 'zod/v4'

/**
 * I05 F3 — actual-state drift detection + auto-reconcile.
 *
 * A report is persisted for every scan (manual or scheduled): clean drift
 * reports are evidence, a Docker/actual-state or runtime-trigger refusal is
 * never reported as clean/zero and always names the missing dependency plus the
 * manual path. Policies are scoped per organization + environment name, with a
 * cooldown and a pause lease (owner + expiry) that prevent duplicate triggers.
 */

export const DRIFT_RECONCILIATION_MANUAL_PATH =
    'docs/feature-wave/I05-integration.md § I05 F3 Drift reconciliation (manual): run `docker ps --filter label=deployer.managed=true --filter label=deployer.managed_reason=deployment_execution` and `docker service ls --filter label=deployer.managed=true`, compare each label set with the latest successful deployment for that service/environment, then redeploy the affected service with `POST /deployments/trigger` (or the console redeploy action) and scan again. If Docker is unreachable, restore the Docker socket/engine connection first; drift cannot be measured without the actual-state source.'
export const DRIFT_DOCKER_DEPENDENCY = 'docker-engine'
export const DRIFT_DOCKER_UNAVAILABLE_CODE = 'docker_actual_state_unavailable'
export const DRIFT_TRIGGER_DEPENDENCY = 'runtime-deployment-trigger'
export const DRIFT_TRIGGER_UNAVAILABLE_CODE = 'runtime_trigger_unavailable'

export const driftPolicyModeSchema = z.enum(['alert', 'reconcile', 'ignore'])
export type DriftPolicyMode = z.output<typeof driftPolicyModeSchema>

export const driftScanTriggerSchema = z.enum(['manual', 'scheduled'])
export type DriftScanTrigger = z.output<typeof driftScanTriggerSchema>

export const driftReportStatusSchema = z.enum([
    'clean',
    'drifted',
    'reconciled',
    'partial',
    'refused',
    'ignored',
])
export type DriftReportStatus = z.output<typeof driftReportStatusSchema>

export const driftSeveritySchema = z.enum(['minor', 'major'])
export type DriftSeverity = z.output<typeof driftSeveritySchema>

export const driftTypeSchema = z.enum([
    'deployment_id_mismatch',
    'image_ref_mismatch',
    'both_mismatch',
    'never_deployed',
    'failed',
])
export type DriftType = z.output<typeof driftTypeSchema>

export const driftActionOutcomeSchema = z.enum([
    'triggered',
    'refused',
    'alerted',
    'ignored',
    'skipped_paused',
    'skipped_cooldown',
])
export type DriftActionOutcome = z.output<typeof driftActionOutcomeSchema>

export const driftRefusalSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
})
export type DriftRefusal = z.output<typeof driftRefusalSchema>

export const driftPolicySchema = z.object({
    id: z.string().nullable(),
    persisted: z.boolean(),
    organizationId: z.string(),
    environment: z.string(),
    environmentId: z.string().nullable(),
    mode: driftPolicyModeSchema,
    cooldownSeconds: z.number().int().nonnegative(),
    pausedUntil: z.string().nullable(),
    pauseLeaseOwner: z.string().nullable(),
    pauseReason: z.string().nullable(),
    cooldownUntil: z.string().nullable(),
    rowVersion: z.number().int().nonnegative(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
})
export type DriftPolicy = z.output<typeof driftPolicySchema>

export const driftActionSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    reportId: z.string(),
    environment: z.string(),
    serviceId: z.string(),
    projectId: z.string().nullable(),
    expectedDeploymentId: z.string().nullable(),
    expectedImageRef: z.string().nullable(),
    actualDeploymentId: z.string().nullable(),
    actualImageRef: z.string().nullable(),
    driftType: driftTypeSchema,
    severity: driftSeveritySchema,
    outcome: driftActionOutcomeSchema,
    triggeredDeploymentId: z.string().nullable(),
    refusal: driftRefusalSchema.nullable(),
    detail: z.string(),
    createdBy: z.string(),
    createdAt: z.string(),
})
export type DriftAction = z.output<typeof driftActionSchema>

export const driftReportSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    environment: z.string(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    mode: driftPolicyModeSchema,
    trigger: driftScanTriggerSchema,
    status: driftReportStatusSchema,
    totalServices: z.number().int().nonnegative(),
    driftedCount: z.number().int().nonnegative(),
    cleanCount: z.number().int().nonnegative(),
    reconciledCount: z.number().int().nonnegative(),
    refusedCount: z.number().int().nonnegative(),
    report: z.record(z.string(), z.unknown()),
    refusal: driftRefusalSchema.nullable(),
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type DriftReport = z.output<typeof driftReportSchema>

export const driftReportDetailSchema = driftReportSchema.extend({
    actions: z.array(driftActionSchema),
})
export type DriftReportDetail = z.output<typeof driftReportDetailSchema>

export const driftPolicyEnvironmentSchema = z.string().trim().min(1).max(120)

export const getDriftPolicyQuerySchema = z.object({
    environment: driftPolicyEnvironmentSchema,
})
export type GetDriftPolicyQuery = z.output<typeof getDriftPolicyQuerySchema>

export const listDriftPoliciesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ListDriftPoliciesQuery = z.output<
    typeof listDriftPoliciesQuerySchema
>

export const setDriftPolicyInputSchema = z
    .object({
        environment: driftPolicyEnvironmentSchema,
        environmentId: z.uuid().nullable().optional(),
        mode: driftPolicyModeSchema,
        cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
        rowVersion: z.number().int().nonnegative().optional(),
    })
    .strict()
export type SetDriftPolicyInput = z.output<typeof setDriftPolicyInputSchema>

export const pauseDriftPolicyInputSchema = z
    .object({
        environment: driftPolicyEnvironmentSchema,
        durationSeconds: z
            .number()
            .int()
            .min(1)
            .max(7 * 24 * 60 * 60)
            .optional(),
        reason: z.string().trim().max(500).optional(),
        rowVersion: z.number().int().nonnegative().optional(),
    })
    .strict()
export type PauseDriftPolicyInput = z.output<typeof pauseDriftPolicyInputSchema>

export const resumeDriftPolicyInputSchema = z
    .object({
        environment: driftPolicyEnvironmentSchema,
        rowVersion: z.number().int().nonnegative().optional(),
    })
    .strict()
export type ResumeDriftPolicyInput = z.output<
    typeof resumeDriftPolicyInputSchema
>

export const scanDriftInputSchema = z
    .object({
        environment: driftPolicyEnvironmentSchema,
        projectId: z.uuid().nullable().optional(),
    })
    .strict()
export type ScanDriftInput = z.output<typeof scanDriftInputSchema>

export const listDriftReportsQuerySchema = z.object({
    environment: driftPolicyEnvironmentSchema.optional(),
    status: driftReportStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ListDriftReportsQuery = z.output<typeof listDriftReportsQuerySchema>

export const getDriftReportQuerySchema = z.object({
    reportId: z.uuid(),
})
export type GetDriftReportQuery = z.output<typeof getDriftReportQuerySchema>

export const listDriftActionsQuerySchema = z.object({
    reportId: z.uuid().optional(),
    environment: driftPolicyEnvironmentSchema.optional(),
    serviceId: z.uuid().optional(),
    outcome: driftActionOutcomeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type ListDriftActionsQuery = z.output<typeof listDriftActionsQuerySchema>

export const DRIFT_REFUSED_CODE = 'DRIFT_REFUSED'
export const DRIFT_REFUSED_STATUS = 424

export const driftRefusedPayloadSchema = z.object({
    code: z.string().min(1),
    dependency: z.string().min(1),
    reason: z.string().min(1),
    manualPath: z.string().min(1),
    reportId: z.uuid().nullable().optional(),
    actionId: z.uuid().nullable().optional(),
})
export type DriftRefusedPayload = z.infer<typeof driftRefusedPayloadSchema>

export const DRIFT_CONFLICT_CODE = 'DRIFT_CONFLICT'
export const DRIFT_CONFLICT_STATUS = 409

export const driftConflictPayloadSchema = z.object({
    code: z.string().min(1),
    reason: z.string().min(1),
    policyId: z.uuid().nullable().optional(),
})
export type DriftConflictPayload = z.infer<typeof driftConflictPayloadSchema>
