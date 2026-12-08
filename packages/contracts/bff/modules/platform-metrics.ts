import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Platform operational metrics — the one read the console and a Prometheus
 * scrape use to answer "what is this deployment doing, and what needs an
 * operator?".
 *
 * ── WHY THE SHAPE IS FLAT AND NULLABLE ─────────────────────────────────────
 * A metric that could not be read is NOT zero. Every block that can fail is
 * `null` (or its fields are) and the source is named in `notChecked`/`denied`.
 * A source the caller may not read is `denied`, not `notChecked`: a retry does
 * not fix a missing capability.
 *
 * ── WHY `/metrics` IS NOT AN oRPC PROCEDURE ────────────────────────────────
 * Prometheus reads the text exposition format, not JSON. The BFF serves that
 * body from a plain controller and composes the same snapshot the JSON read
 * uses, so the two surfaces cannot disagree about a count.
 */

// ─── Vocabulary ───────────────────────────────────────────────────────────

/** One read that can be unavailable, refused or absent. */
export const platformMetricSourceSchema = z.enum([
    'deployments',
    'deploymentAlerts',
    'queue',
    'inventory',
    'nodes',
    'engine',
    'backups',
    'certificates',
    'apiTokens',
    'slo',
])
export type PlatformMetricSource = z.output<typeof platformMetricSourceSchema>

/**
 * The alert codes the platform can currently emit.
 *
 * A code is stable (a dashboard or a runbook may key on it); a threshold change
 * is a documented behaviour change, not a new code.
 */
export const platformAlertCodeSchema = z.enum([
    'node-down',
    'deployment-failure-streak',
    'backup-failed',
    'backup-overdue',
    'certificate-expiring',
    'certificate-expired',
    'api-token-expiring',
    'api-token-expired',
    'scanner-gate-blocked',
    'slo-budget-exhausted',
    'slo-burn-rate',
])
export type PlatformAlertCode = z.output<typeof platformAlertCodeSchema>

/**
 * `blocking`: the platform is down, or data loss / an outage is already in
 * progress. `action`: an operator should act before it becomes one.
 *
 * The same two levels the inbox and the status page use, so a console does not
 * have to learn a third severity vocabulary.
 */
export const platformAlertSeveritySchema = z.enum(['blocking', 'action'])
export type PlatformAlertSeverity = z.output<typeof platformAlertSeveritySchema>

export const platformAlertSchema = z.object({
    code: platformAlertCodeSchema,
    severity: platformAlertSeveritySchema,
    /** What the alert is about: a node, service, host, backup or token name. */
    subject: z.string(),
    /** One safe sentence; no secret, token value or archive content. */
    message: z.string(),
    /**
     * When the condition began, when the data proves it. `null` means the
     * transition time is not recorded — never "it began now".
     */
    since: z.iso.datetime().nullable(),
})
export type PlatformAlert = z.output<typeof platformAlertSchema>

// ─── Summary blocks ───────────────────────────────────────────────────────

export const platformDeploymentCountsSchema = z.object({
    total: z.number().int().nonnegative(),
    /** Every status is present; a status with no rows is a true zero. */
    byStatus: z.record(deploymentStatusSchema, z.number().int().nonnegative()),
})
export type PlatformDeploymentCounts = z.output<
    typeof platformDeploymentCountsSchema
>

export const platformQueueCountsSchema = z.object({
    /** Jobs waiting to be claimed (`status = queued`). */
    ready: z.number().int().nonnegative(),
    /** Jobs a worker holds (`claimed` + `running`). */
    running: z.number().int().nonnegative(),
    /** Jobs in the dead-letter table; they will not retry without an operator. */
    dead: z.number().int().nonnegative(),
})
export type PlatformQueueCounts = z.output<typeof platformQueueCountsSchema>

export const platformInventoryCountsSchema = z.object({
    services: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    groups: z.number().int().nonnegative(),
})
export type PlatformInventoryCounts = z.output<
    typeof platformInventoryCountsSchema
>

export const platformFleetRegistryCountsSchema = z.object({
    active: z.number().int().nonnegative(),
    suspect: z.number().int().nonnegative(),
    draining: z.number().int().nonnegative(),
    revoked: z.number().int().nonnegative(),
})
export type PlatformFleetRegistryCounts = z.output<
    typeof platformFleetRegistryCountsSchema
>

export const platformFleetEngineCountsSchema = z.object({
    active: z.number().int().nonnegative(),
    down: z.number().int().nonnegative(),
    managers: z.number().int().nonnegative(),
    workers: z.number().int().nonnegative(),
})
export type PlatformFleetEngineCounts = z.output<
    typeof platformFleetEngineCountsSchema
>

export const platformFleetCountsSchema = z.object({
    /** Registry rows, by the fleet's own lifecycle status. */
    registry: platformFleetRegistryCountsSchema.nullable(),
    /** The local Docker engine's inventory, including nodes it reports down. */
    engine: platformFleetEngineCountsSchema.nullable(),
})
export type PlatformFleetCounts = z.output<typeof platformFleetCountsSchema>

export const platformBackupDestinationSchema = z.object({
    configured: z.boolean(),
    misconfigured: z.boolean(),
    /** Null when the destination has not been probed. */
    healthy: z.boolean().nullable(),
    /** `s3://bucket/prefix`, never a credential-bearing URL. */
    label: z.string().nullable(),
    reason: z.string().nullable(),
})
export type PlatformBackupDestination = z.output<
    typeof platformBackupDestinationSchema
>

export const platformBackupRecordSchema = z.object({
    id: z.string(),
    createdAt: z.iso.datetime(),
    status: z.enum(['creating', 'completed', 'failed']),
    sizeBytes: z.number().int().nonnegative(),
    error: z.string().nullable(),
})
export type PlatformBackupRecord = z.output<typeof platformBackupRecordSchema>

export const platformBackupDrillSchema = z.object({
    status: z.enum(['passed', 'failed']),
    finishedAt: z.iso.datetime(),
    message: z.string(),
})
export type PlatformBackupDrill = z.output<typeof platformBackupDrillSchema>

export const platformBackupSummarySchema = z.object({
    destination: platformBackupDestinationSchema,
    /** The newest archive of any status. */
    latest: platformBackupRecordSchema.nullable(),
    /** The newest archive whose status is `completed`. */
    lastCompleted: platformBackupRecordSchema.nullable(),
    /** The most recent restore drill recorded on any archive. */
    lastDrill: platformBackupDrillSchema.nullable(),
})
export type PlatformBackupSummary = z.output<typeof platformBackupSummarySchema>

export const platformCertificateCountsSchema = z.object({
    total: z.number().int().nonnegative(),
    valid: z.number().int().nonnegative(),
    /** The fleet's own 30-day `expiring` status, not this module's 14-day alert window. */
    expiring: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
    missing: z.number().int().nonnegative(),
    /** Certificates whose parsed `notAfter` is within 14 days of the read. */
    expiringSoon: z.number().int().nonnegative(),
})
export type PlatformCertificateCounts = z.output<
    typeof platformCertificateCountsSchema
>

export const platformApiTokenCountsSchema = z.object({
    /** The only key inventory the identity service exposes is the caller's own. */
    scope: z.literal('caller'),
    total: z.number().int().nonnegative(),
    expiringSoon: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
})
export type PlatformApiTokenCounts = z.output<
    typeof platformApiTokenCountsSchema
>

// ─── SLOs and error budgets ───────────────────────────────────────────────

/**
 * The four objectives the platform can measure from evidence it already stores.
 *
 * `availability` and `latency` read the service-health probe history; the two
 * deployment objectives read release rows. Nothing here asks a service for a new
 * metric: an objective is a statement about samples that already exist.
 */
export const platformSloKindSchema = z.enum([
    'availability',
    'latency',
    'deployment-success',
    'deployment-latency',
])
export type PlatformSloKind = z.output<typeof platformSloKindSchema>

/** A service objective is about one service; a deployment objective is about a project. */
export const platformSloScopeSchema = z.enum(['service', 'project'])
export type PlatformSloScope = z.output<typeof platformSloScopeSchema>

/**
 * `meeting`: the budget is intact and the burn rates are quiet.
 * `at-risk`: a fast window is burning faster than the objective can refund.
 * `exhausted`: the thirty-day budget is gone or a critical burn window tripped.
 * `unknown`: too few samples to judge; never a silent healthy.
 */
export const platformSloStateSchema = z.enum([
    'meeting',
    'at-risk',
    'exhausted',
    'unknown',
])
export type PlatformSloState = z.output<typeof platformSloStateSchema>

/** One measurement window, reduced to what a burn-rate decision reads. */
export const platformSloWindowSchema = z.object({
    seconds: z.number().int().positive(),
    samples: z.number().int().nonnegative(),
    good: z.number().int().nonnegative(),
    /** p95 in the window; null when no sample carried a duration. */
    p95Ms: z.number().nonnegative().nullable(),
    /** Bad ratio ÷ allowed bad ratio. Null with no samples, never zero. */
    burnRate: z.number().nonnegative().nullable(),
})
export type PlatformSloWindow = z.output<typeof platformSloWindowSchema>

export const platformSloErrorBudgetSchema = z.object({
    /** Bad samples the objective allows inside the thirty-day window. */
    allowed: z.number().nonnegative(),
    consumed: z.number().nonnegative(),
    remaining: z.number().nonnegative(),
    /** Remaining ÷ all samples; 1 means untouched, 0 means exhausted. */
    remainingRatio: z.number().min(0).max(1),
    exhausted: z.boolean(),
})
export type PlatformSloErrorBudget = z.output<
    typeof platformSloErrorBudgetSchema
>

/** The multi-window burn rates a fast/slow alert policy reads. */
export const platformSloBurnRateSchema = z.object({
    oneHour: z.number().nonnegative().nullable(),
    sixHours: z.number().nonnegative().nullable(),
    day: z.number().nonnegative().nullable(),
})
export type PlatformSloBurnRate = z.output<typeof platformSloBurnRateSchema>

export const platformSloObjectiveSchema = z.object({
    /** Stable id: `service:<serviceId>:availability`, `project:<projectId>:deployment-success`. */
    key: z.string().min(1),
    kind: platformSloKindSchema,
    scope: platformSloScopeSchema,
    serviceId: z.uuid().nullable(),
    projectId: z.uuid(),
    /** The service or project name, as the row records it. */
    subject: z.string(),
    /** The share of good samples the objective promises (0 < target ≤ 1). */
    target: z.number().gt(0).max(1),
    /** The budget window: thirty days for every objective. */
    windowSeconds: z.number().int().positive(),
    /** The latency ceiling in milliseconds; null for success-rate objectives. */
    thresholdMs: z.number().int().positive().nullable(),
    /** Samples in the budget window; below the minimum the state is `unknown`. */
    samples: z.number().int().nonnegative(),
    good: z.number().int().nonnegative(),
    /** Good ÷ samples; null with no samples. */
    observedRatio: z.number().min(0).max(1).nullable(),
    /** p95 over the budget window; null when the samples carried no duration. */
    observedP95Ms: z.number().nonnegative().nullable(),
    errorBudget: platformSloErrorBudgetSchema,
    burnRate: platformSloBurnRateSchema,
    state: platformSloStateSchema,
})
export type PlatformSloObjective = z.output<typeof platformSloObjectiveSchema>

export const platformSloSummarySchema = z.object({
    /** Every objective that could be computed, bounded by the composer. */
    objectives: z.array(platformSloObjectiveSchema),
    /** Objectives whose budget is exhausted; the blocking alert count. */
    exhausted: z.number().int().nonnegative(),
    /** Objectives burning too fast to stay inside the budget. */
    atRisk: z.number().int().nonnegative(),
    /** The whole read, so a caller can compare the two counters with the list. */
    generatedAt: z.iso.datetime(),
})
export type PlatformSloSummary = z.output<typeof platformSloSummarySchema>

export const platformOperationalSummarySchema = z.object({
    /** Null when the deployment counts could not be read. */
    deployments: platformDeploymentCountsSchema.nullable(),
    queue: platformQueueCountsSchema.nullable(),
    inventory: platformInventoryCountsSchema.nullable(),
    fleet: platformFleetCountsSchema,
    backups: platformBackupSummarySchema.nullable(),
    certificates: platformCertificateCountsSchema.nullable(),
    apiTokens: platformApiTokenCountsSchema.nullable(),
    /** Null when the objectives or their samples could not be read. */
    slo: platformSloSummarySchema.nullable(),
    alerts: z.array(platformAlertSchema),
    notChecked: z.array(platformMetricSourceSchema),
    denied: z.array(platformMetricSourceSchema),
    generatedAt: z.iso.datetime(),
})
export type PlatformOperationalSummary = z.output<
    typeof platformOperationalSummarySchema
>

const summaryOps = standard.zod(
    platformOperationalSummarySchema,
    'platformOperationalSummary'
)

/**
 * The authenticated summary the console renders.
 *
 * Requires `analytics:read`. The service legs are still enforced by their
 * owners, so a caller with a narrower role sees `denied` for the blocks it may
 * not read instead of a fabricated zero. The Prometheus body at `/metrics`
 * is composed from the same snapshot and requires the same capability.
 */
export const platformOperationalSummaryContract = summaryOps
    .list()
    .path('/platform/metrics/summary')
    .input(z.object({}))
    .output(platformOperationalSummarySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The screen-shaped metrics namespace. */
export const metricsContract = oc.router({
    summary: platformOperationalSummaryContract,
})
