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

// ─── Series, catalog and store status ─────────────────────────────────────

/**
 * One time-series read: a metric over a window, optionally for one service.
 *
 * `stepSeconds` null asks the store to choose a resolution (target ≤ 300
 * points); a bucket that holds no sample is OMITTED, never filled with a zero.
 */
export const metricSeriesQuerySchema = z.object({
    metric: z.string().min(1).max(200),
    /** Null reads the platform-wide series (host metrics, no owning service). */
    serviceId: z.string().nullable().default(null),
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    stepSeconds: z.number().int().min(10).max(3600).nullable().default(null),
})
export type MetricSeriesQuery = z.output<typeof metricSeriesQuerySchema>

/**
 * One non-empty bucket. A bucket exists only because at least one sample landed
 * in it; the store never synthesizes an empty point.
 */
export const metricSeriesPointSchema = z.object({
    at: z.iso.datetime(),
    avg: z.number(),
    min: z.number(),
    max: z.number(),
    sum: z.number(),
    samples: z.number().int().positive(),
})
export type MetricSeriesPoint = z.output<typeof metricSeriesPointSchema>

/** Where the points came from: the short-retention samples, the rollups, or nowhere. */
export const metricSeriesSourceSchema = z.enum(['raw', 'rollup', 'none'])
export type MetricSeriesSource = z.output<typeof metricSeriesSourceSchema>

/** How a reader should draw a point; every point carries all four aggregates. */
export const metricSeriesAggregationSchema = z.enum([
    'avg',
    'min',
    'max',
    'sum',
])
export type MetricSeriesAggregation = z.output<
    typeof metricSeriesAggregationSchema
>

/**
 * `complete` means at least 95 % of the expected buckets returned a sample,
 * `partial` means the window reaches past what the store kept, `none` means the
 * window answered with no data at all. Coverage is evidence, not a promise.
 */
export const metricSeriesCoverageSchema = z.enum([
    'complete',
    'partial',
    'none',
])
export type MetricSeriesCoverage = z.output<typeof metricSeriesCoverageSchema>

export const metricSeriesSchema = z.object({
    metric: z.string(),
    serviceId: z.string().nullable(),
    /** The window actually queried; clamped to the source's retention start. */
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    stepSeconds: z.number().int(),
    aggregation: metricSeriesAggregationSchema,
    source: metricSeriesSourceSchema,
    coverage: metricSeriesCoverageSchema,
    expectedBuckets: z.number().int().nonnegative(),
    returnedBuckets: z.number().int().nonnegative(),
    /** Oldest instant the chosen source still holds; null when it is empty. */
    retentionFrom: z.iso.datetime().nullable(),
    /** Oldest first; empty buckets are omitted. */
    points: z.array(metricSeriesPointSchema),
})
export type MetricSeries = z.output<typeof metricSeriesSchema>

/** One metric the store has samples for. */
export const metricCatalogEntrySchema = z.object({
    name: z.string(),
    kind: z.enum(['gauge', 'counter']),
    /** Distinct series keys behind the metric. */
    seriesCount: z.number().int().nonnegative(),
    oldestAt: z.iso.datetime().nullable(),
    newestAt: z.iso.datetime().nullable(),
})
export type MetricCatalogEntry = z.output<typeof metricCatalogEntrySchema>

export const metricCatalogServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
})
export type MetricCatalogService = z.output<typeof metricCatalogServiceSchema>

export const metricCatalogSchema = z.object({
    metrics: z.array(metricCatalogEntrySchema),
    services: z.array(metricCatalogServiceSchema),
    generatedAt: z.iso.datetime(),
})
export type MetricCatalog = z.output<typeof metricCatalogSchema>

/** Where the effective metric retention value came from. */
export const metricRetentionSourceSchema = z.enum([
    'policy',
    'environment',
    'default',
])
export type MetricRetentionSource = z.output<typeof metricRetentionSourceSchema>

/**
 * The sampler's heartbeat, exposed so a chart can say "the collector is down"
 * instead of "there is no data". A stale `lastSuccessAt` is the difference.
 *
 * `rawRetentionHours` and `rollupRetentionDays` are the EFFECTIVE values: a
 * stored retention_policies row wins; the environment is a fallback only when
 * no row exists. `configurationError` reports an invalid stored row that kept
 * the safe fallback instead of being silently clamped.
 */
export const metricStoreStatusSchema = z.object({
    /** True while the ingest lease is held and has not expired. */
    running: z.boolean(),
    lastSuccessAt: z.iso.datetime().nullable(),
    lastStartedAt: z.iso.datetime().nullable(),
    lastFinishedAt: z.iso.datetime().nullable(),
    /** The last failure, verbatim; null after a success clears it. */
    lastError: z.string().nullable(),
    sampledContainers: z.number().int().nonnegative(),
    writtenSamples: z.number().int().nonnegative(),
    oldestSampleAt: z.iso.datetime().nullable(),
    newestSampleAt: z.iso.datetime().nullable(),
    rawRetentionHours: z.number(),
    rawRetentionSource: metricRetentionSourceSchema,
    rollupBucketSeconds: z.number().int().positive(),
    rollupRetentionDays: z.number(),
    rollupRetentionSource: metricRetentionSourceSchema,
    /** Why a stored metric retention row is unusable, or null when valid. */
    configurationError: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})
export type MetricStoreStatus = z.output<typeof metricStoreStatusSchema>

// ─── Dashboards ───────────────────────────────────────────────────────────

export const observabilityDashboardPanelKindSchema = z.enum([
    'line',
    'stat',
    'table',
])
export type ObservabilityDashboardPanelKind = z.output<
    typeof observabilityDashboardPanelKindSchema
>

export const observabilityDashboardAggregationSchema = z.enum([
    'avg',
    'min',
    'max',
    'sum',
])
export type ObservabilityDashboardAggregation = z.output<
    typeof observabilityDashboardAggregationSchema
>

/** One saved query on a dashboard; `kind` and `options` only decide how it is drawn. */
export const observabilityDashboardPanelSchema = z.object({
    id: z.string().min(1),
    title: z.string(),
    kind: observabilityDashboardPanelKindSchema,
    metric: z.string(),
    serviceId: z.string().nullable(),
    aggregation: observabilityDashboardAggregationSchema,
    /** Null inherits the dashboard's step. */
    stepSeconds: z.number().int().nullable(),
    position: z.number().int().min(0),
    options: z.record(z.string(), z.unknown()),
})
export type ObservabilityDashboardPanel = z.output<
    typeof observabilityDashboardPanelSchema
>

/** A panel as a write carries it: the id is assigned by the store. */
export const observabilityDashboardPanelInputSchema =
    observabilityDashboardPanelSchema.omit({ id: true })
export type ObservabilityDashboardPanelInput = z.output<
    typeof observabilityDashboardPanelInputSchema
>

export const observabilityDashboardSchema = z.object({
    id: z.string().min(1),
    name: z.string(),
    description: z.string().nullable(),
    timeRangeSeconds: z.number().int(),
    stepSeconds: z.number().int(),
    isDefault: z.boolean(),
    /** Display order; the array is already sorted by `position`. */
    panels: z.array(observabilityDashboardPanelSchema),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type ObservabilityDashboard = z.output<
    typeof observabilityDashboardSchema
>

export const observabilityDashboardCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).nullable().default(null),
    timeRangeSeconds: z.number().int().min(300).max(2_592_000).default(3600),
    stepSeconds: z.number().int().min(10).max(3600).default(60),
    isDefault: z.boolean().default(false),
    panels: z.array(observabilityDashboardPanelInputSchema).max(12).default([]),
})
export type ObservabilityDashboardCreate = z.output<
    typeof observabilityDashboardCreateSchema
>

/**
 * A partial edit. Fields are optional WITHOUT defaults: a PATCH that omits
 * `stepSeconds` must not silently reset it to 60. `panels` present replaces the
 * panel set atomically; omitted leaves it untouched.
 */
export const observabilityDashboardUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(2000).nullable().optional(),
    timeRangeSeconds: z.number().int().min(300).max(2_592_000).optional(),
    stepSeconds: z.number().int().min(10).max(3600).optional(),
    isDefault: z.boolean().optional(),
    panels: z.array(observabilityDashboardPanelInputSchema).max(12).optional(),
})
export type ObservabilityDashboardUpdate = z.output<
    typeof observabilityDashboardUpdateSchema
>

export const observabilityDashboardDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type ObservabilityDashboardDeleteResult = z.output<
    typeof observabilityDashboardDeleteResultSchema
>

// ─── Traces (Tempo) ───────────────────────────────────────────────────────

const traceIdSchema = z.string().regex(/^[0-9a-f]{32}$/i, 'a 32-hex trace id')
const spanIdSchema = z.string().regex(/^[0-9a-f]{16}$/i, 'a 16-hex span id')

/** `unknown` covers an id that did not decode or a kind the store did not name. */
export const traceSpanKindSchema = z.enum([
    'internal',
    'server',
    'client',
    'producer',
    'consumer',
    'unknown',
])
export type TraceSpanKind = z.output<typeof traceSpanKindSchema>

export const traceSpanStatusSchema = z.enum(['ok', 'error', 'unset'])
export type TraceSpanStatus = z.output<typeof traceSpanStatusSchema>

export const traceSpanSchema = z.object({
    traceId: traceIdSchema,
    spanId: spanIdSchema,
    parentSpanId: spanIdSchema.nullable(),
    name: z.string(),
    serviceName: z.string(),
    kind: traceSpanKindSchema,
    startedAt: z.iso.datetime(),
    durationMs: z.number(),
    status: traceSpanStatusSchema,
    /** Span attributes plus the resource's, bounded to 32 keys and 500 chars. */
    attributes: z.record(z.string(), z.string()),
})
export type TraceSpan = z.output<typeof traceSpanSchema>

/** One trace in a search result: the root's identity plus bounded counters. */
export const traceSummarySchema = z.object({
    traceId: z.string().min(1),
    rootName: z.string(),
    rootServiceName: z.string(),
    startedAt: z.iso.datetime(),
    durationMs: z.number(),
    spanCount: z.number().int().nonnegative(),
    errorCount: z.number().int().nonnegative(),
    /** Which search term matched; null when the store did not say. */
    matchedOn: z.string().nullable(),
})
export type TraceSummary = z.output<typeof traceSummarySchema>

export const traceSearchQuerySchema = z.object({
    service: z.string().nullable().default(null),
    operation: z.string().nullable().default(null),
    minDurationMs: z.number().int().min(0).nullable().default(null),
    from: z.iso.datetime().nullable().default(null),
    to: z.iso.datetime().nullable().default(null),
    limit: z.number().int().min(1).max(200).default(50),
})
export type TraceSearchQuery = z.output<typeof traceSearchQuerySchema>

/**
 * The trace store's reachability, reported beside every answer.
 *
 * `configured: false` is not an error: no trace backend is part of this
 * install. `error` is truncated to 300 characters and never carries a token.
 */
export const traceStoreStatusSchema = z.object({
    configured: z.boolean(),
    store: z.literal('tempo'),
    reachable: z.boolean(),
    error: z.string().nullable(),
    checkedAt: z.iso.datetime(),
})
export type TraceStoreStatus = z.output<typeof traceStoreStatusSchema>

export const traceSearchResultSchema = z.object({
    status: traceStoreStatusSchema,
    traces: z.array(traceSummarySchema),
    /** True when the store answered exactly `limit` traces: more may exist. */
    truncated: z.boolean(),
})
export type TraceSearchResult = z.output<typeof traceSearchResultSchema>

export const traceDetailSchema = z.object({
    status: traceStoreStatusSchema,
    traceId: z.string().min(1),
    /** Null when no span could be read. */
    startedAt: z.iso.datetime().nullable(),
    durationMs: z.number().nullable(),
    /** Distinct service names, sorted. */
    services: z.array(z.string()),
    /** Oldest first; a trace with no readable span is an empty list, not an error. */
    spans: z.array(traceSpanSchema),
})
export type TraceDetail = z.output<typeof traceDetailSchema>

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

const seriesOps = standard.zod(metricSeriesSchema, 'metricSeries')
const catalogOps = standard.zod(metricCatalogSchema, 'metricCatalog')
const storeStatusOps = standard.zod(
    metricStoreStatusSchema,
    'metricStoreStatus'
)
const dashboardsOps = standard.zod(
    observabilityDashboardSchema,
    'observabilityDashboard'
)
const dashboardCreateOps = standard.zod(
    observabilityDashboardSchema,
    'observabilityDashboardCreate'
)
const dashboardUpdateOps = standard.zod(
    observabilityDashboardSchema,
    'observabilityDashboardUpdate'
)
const dashboardDeleteOps = standard.zod(
    observabilityDashboardDeleteResultSchema,
    'observabilityDashboardDelete'
)
const traceSearchOps = standard.zod(
    traceSearchResultSchema,
    'traceSearchResult'
)
const traceDetailOps = standard.zod(traceDetailSchema, 'traceDetail')
const traceStatusOps = standard.zod(traceStoreStatusSchema, 'traceStoreStatus')

/** One metric over a window; `from`/`to` are clamped to what the store kept. */
export const metricSeriesContract = seriesOps
    .list()
    .path('/platform/metrics/series')
    .input(metricSeriesQuerySchema)
    .output(metricSeriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The metrics and services a dashboard's metric picker offers. */
export const metricCatalogContract = catalogOps
    .read()
    .path('/platform/metrics/catalog')
    .input(z.object({}))
    .output(metricCatalogSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The sampler's heartbeat. This is the ONLY read that distinguishes "no data"
 * from "the collector is down"; a chart must not conflate the two.
 */
export const metricStoreStatusContract = storeStatusOps
    .read()
    .path('/platform/metrics/store/status')
    .input(z.object({}))
    .output(metricStoreStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityDashboardsContract = dashboardsOps
    .list()
    .path('/platform/metrics/dashboards')
    .input(z.object({}))
    .output(z.array(observabilityDashboardSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityDashboardCreateContract = dashboardCreateOps
    .create()
    .path('/platform/metrics/dashboards')
    .input((b) => b.body(observabilityDashboardCreateSchema))
    .output(observabilityDashboardSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityDashboardUpdateContract = dashboardUpdateOps
    .patch()
    .path('/platform/metrics/dashboards/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(observabilityDashboardUpdateSchema)
    )
    .output(observabilityDashboardSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityDashboardDeleteContract = dashboardDeleteOps
    .delete()
    .path('/platform/metrics/dashboards/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(observabilityDashboardDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Tempo's trace search; a store that is absent answers `configured: false`. */
export const traceSearchContract = traceSearchOps
    .list()
    .path('/platform/traces/search')
    .input(traceSearchQuerySchema)
    .output(traceSearchResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const traceGetContract = traceDetailOps
    .read()
    .path('/platform/traces/{traceId}')
    .input((b) => b.params(z.object({ traceId: z.string().min(1).max(200) })))
    .output(traceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const traceStatusContract = traceStatusOps
    .read()
    .path('/platform/traces/status')
    .input(z.object({}))
    .output(traceStoreStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The screen-shaped metrics namespace. */
export const metricsContract = oc.router({
    summary: platformOperationalSummaryContract,
    series: metricSeriesContract,
    catalog: metricCatalogContract,
    storeStatus: metricStoreStatusContract,
    dashboards: observabilityDashboardsContract,
    dashboardCreate: observabilityDashboardCreateContract,
    dashboardUpdate: observabilityDashboardUpdateContract,
    dashboardDelete: observabilityDashboardDeleteContract,
    traceSearch: traceSearchContract,
    // Static route before the `{traceId}` parameter route: `/platform/traces/status`
    // must never be read as a trace id.
    traceStatus: traceStatusContract,
    traceGet: traceGetContract,
})
