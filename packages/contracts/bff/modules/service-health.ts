import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Service health and components — two tabs of one service.
 *
 * ── WHAT IS REAL ───────────────────────────────────────────────────────────
 * The service row declares its health check (path, method, scheme, host, port, interval,
 * timeout, retries, start period, expected status/text, command), its process list, its port
 * mappings and its desired replicas. The runtime reports each container's Docker status,
 * Docker health, restart count, start time and port bindings. The runtime also lists the
 * deployments of the service, and the probe store records each check result (see below).
 *
 * ── WHAT IS STORED ─────────────────────────────────────────────────────────
 * The platform stores every probe result the fleet probe runner records: status, message,
 * latency and (when the check reported it) the HTTP status. This module exposes a bounded
 * 24-hour history, day/week/month uptime, the latest probe and the service's alert settings.
 * `historyStored` says whether that read succeeded: false means the history could not be read
 * or is not stored, true with zero points means the store answered but has no samples. A screen
 * renders that distinction instead of inventing a probe. The health service's own `/health`
 * check is the PLATFORM's readiness, not this service's, so it is not folded in here.
 *
 * ── WHY A CONTAINER IS NOT ATTRIBUTED TO A DECLARED PROCESS ────────────────
 * A container carries its service id, never the Procfile process that started it. The runtime
 * exposes processes per CONTAINER, not per declared name, so `association` is `service`: every
 * container of the service is matched to the service, and no row claims a process it cannot see.
 *
 * Every exported symbol is prefixed `serviceHealth…` / `serviceComponent…`: `index.ts`
 * re-exports every module with `export *`.
 */

// ─── Shared vocabulary ──────────────────────────────────────────────────────

export const serviceHealthSourceSchema = z.enum(['containers', 'deployments'])
export type ServiceHealthSource = z.output<typeof serviceHealthSourceSchema>

/**
 * Where a screen's evidence came from. `history` is the per-check result store, so a
 * failed history read is named next to the container and deployment reads instead of
 * being mistaken for "no probe has ever run".
 */
export const serviceHealthEvidenceSourceSchema = z.enum([
    'containers',
    'deployments',
    'history',
])
export type ServiceHealthEvidenceSource = z.output<
    typeof serviceHealthEvidenceSourceSchema
>

const serviceIdSchema = z.uuid()

/**
 * The health check the service row declares. Nullable fields are genuinely unset, which means
 * "the runner's default", not "disabled".
 */
export const serviceHealthCheckConfigSchema = z.object({
    path: z.string().nullable(),
    method: z.enum(['GET', 'HEAD', 'POST']).nullable(),
    scheme: z.enum(['http', 'https']).nullable(),
    host: z.string().nullable(),
    /** Dedicated probe port; null means the service's own `port`. */
    port: z.number().int().nullable(),
    intervalSeconds: z.number().int().nullable(),
    timeoutSeconds: z.number().int().nullable(),
    retries: z.number().int().nullable(),
    /** `StartPeriod` in seconds. */
    startPeriodSeconds: z.number().int().nullable(),
    /** Required HTTP status; null means "any 2xx". */
    expectedStatus: z.number().int().nullable(),
    expectedText: z.string().nullable(),
    /** A shell command run in the container instead of an HTTP probe. */
    command: z.string().nullable(),
})
export type ServiceHealthCheckConfig = z.output<
    typeof serviceHealthCheckConfigSchema
>

/** The container fields both tabs read, straight from the runtime's container list. */
export const serviceHealthContainerSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    status: z.enum([
        'created',
        'running',
        'paused',
        'restarting',
        'exited',
        'dead',
        'unknown',
    ]),
    health: z.enum(['healthy', 'unhealthy', 'starting', 'none']),
    restartCount: z.number().int().nonnegative(),
    startedAt: z.string().nullable(),
})
export type ServiceHealthContainer = z.output<
    typeof serviceHealthContainerSchema
>

/** One finished or in-flight deployment of the service; the rollout outcome record. */
export const serviceHealthDeploymentSchema = z.object({
    id: z.uuid(),
    status: z.enum([
        'pending',
        'awaiting_approval',
        'queued',
        'building',
        'deploying',
        'success',
        'failed',
        'cancelled',
    ]),
    /** The environment name is user-defined, not a fixed kind. */
    environment: z.string(),
    createdAt: z.string(),
    /** When the rollout ended; null while it is still running. */
    completedAt: z.string().nullable(),
    errorMessage: z.string().nullable(),
    healthCheckUrl: z.string().nullable(),
})
export type ServiceHealthDeployment = z.output<
    typeof serviceHealthDeploymentSchema
>

// ─── Health tab ─────────────────────────────────────────────────────────────

/** One stored probe result's verdict. */
export const serviceHealthProbeStatusSchema = z.enum([
    'healthy',
    'unhealthy',
    'unknown',
    'starting',
])
export type ServiceHealthProbeStatus = z.output<
    typeof serviceHealthProbeStatusSchema
>

/** One stored probe sample, already reduced to the safe fields the screen renders. */
export const serviceHealthHistoryPointSchema = z.object({
    at: z.iso.datetime(),
    status: serviceHealthProbeStatusSchema,
    latencyMs: z.number().int().nonnegative().nullable(),
    httpStatus: z.number().int().nullable(),
    /**
     * The environment the probe observed, when the runner could resolve one.
     * Optional so a payload from an older server still parses; null means the
     * check is service-scoped.
     */
    environmentId: z.uuid().nullable().optional(),
})
export type ServiceHealthHistoryPoint = z.output<
    typeof serviceHealthHistoryPointSchema
>

/** The bounded 24-hour sample series; points are oldest first. */
export const serviceHealthHistorySchema = z.object({
    windowSeconds: z.number().int().positive(),
    points: z.array(serviceHealthHistoryPointSchema),
    /** True when the window holds more samples than the bounded series carries. */
    truncated: z.boolean(),
})
export type ServiceHealthHistory = z.output<typeof serviceHealthHistorySchema>

/**
 * One uptime window. `percentage` is null unless enough samples exist to mean something:
 * the count still travels, so a screen can say "two samples, not enough" instead of
 * rendering a number that looks like a measurement.
 */
export const serviceHealthUptimeWindowSchema = z.object({
    percentage: z.number().min(0).max(100).nullable(),
    samples: z.number().int().nonnegative(),
    state: z.enum(['known', 'unknown']),
})
export type ServiceHealthUptimeWindow = z.output<
    typeof serviceHealthUptimeWindowSchema
>

export const serviceHealthUptimeSchema = z.object({
    day: serviceHealthUptimeWindowSchema,
    week: serviceHealthUptimeWindowSchema,
    month: serviceHealthUptimeWindowSchema,
})
export type ServiceHealthUptime = z.output<typeof serviceHealthUptimeSchema>

/** The latest stored probe, at any age; null when the service has never been probed. */
export const serviceHealthLastProbeSchema = z.object({
    observedAt: z.iso.datetime(),
    status: serviceHealthProbeStatusSchema,
    latencyMs: z.number().int().nonnegative().nullable(),
    httpStatus: z.number().int().nullable(),
    /** The stored safe message, never a provider response body. */
    message: z.string().nullable(),
})
export type ServiceHealthLastProbe = z.output<
    typeof serviceHealthLastProbeSchema
>

/**
 * One environment's share of the probe history.
 *
 * A service can run in several environments over time (a preview, then
 * production). The service-wide uptime answers "is the service healthy"; this
 * answers "did the probe observe THIS environment". The environment name is the
 * deployment's free-form name; `environmentId` is null on a service-scoped
 * check that predates environment attribution.
 */
export const serviceHealthEnvironmentHistorySchema = z.object({
    environmentId: z.uuid().nullable(),
    environment: z.string().nullable(),
    uptime: serviceHealthUptimeSchema,
    /** Newest probe of this environment; null when the window has none. */
    lastProbe: serviceHealthLastProbeSchema.nullable(),
})
export type ServiceHealthEnvironmentHistory = z.output<
    typeof serviceHealthEnvironmentHistorySchema
>

/**
 * The service's alert settings. The webhook URL and email address are never returned,
 * only whether each one is configured.
 */
export const serviceHealthAlertingSchema = z.object({
    enabled: z.boolean(),
    webhookConfigured: z.boolean(),
    emailConfigured: z.boolean(),
    lastFailureAt: z.iso.datetime().nullable(),
    lastRecoveryAt: z.iso.datetime().nullable(),
})
export type ServiceHealthAlerting = z.output<typeof serviceHealthAlertingSchema>

export const serviceHealthViewSchema = z.object({
    serviceId: z.uuid(),
    check: serviceHealthCheckConfigSchema,
    containers: z.array(serviceHealthContainerSchema),
    /** Newest first. Empty when the runtime records no deployment for the service. */
    deployments: z.array(serviceHealthDeploymentSchema),
    /**
     * True when the history store was read. False means the per-check read failed or the
     * store is not available, so the history blocks below are null and `notChecked`
     * names `history`. True with empty points/zero samples means the store answered and
     * has no samples — the honest empty answer, never a fabricated probe.
     */
    historyStored: z.boolean(),
    /** Null only when `historyStored` is false. Empty points when nothing was probed. */
    history: serviceHealthHistorySchema.nullable(),
    /** Null only when `historyStored` is false. Windows with 0 samples are `unknown`. */
    uptime: serviceHealthUptimeSchema.nullable(),
    /**
     * Per-environment uptime and latest probe, newest environment first. Empty
     * when the store answered but no probe carried an environment id; null only
     * when the history read failed.
     */
    environments: z.array(serviceHealthEnvironmentHistorySchema).nullable(),
    /** Null when `historyStored` is false or the service has never been probed. */
    lastProbe: serviceHealthLastProbeSchema.nullable(),
    /** Null when `historyStored` is false or the service stores no alert configuration. */
    alerting: serviceHealthAlertingSchema.nullable(),
    notChecked: z.array(serviceHealthEvidenceSourceSchema),
    denied: z.array(serviceHealthEvidenceSourceSchema),
    generatedAt: z.string(),
})
export type ServiceHealthView = z.output<typeof serviceHealthViewSchema>

// ─── Components tab ─────────────────────────────────────────────────────────

export const serviceComponentProcessSchema = z.object({
    name: z.string().min(1),
    role: z.enum(['web', 'worker']),
    /** Null means the runner's start command for this process. */
    command: z.string().nullable(),
    replicas: z.number().int().nonnegative(),
    /** Null means the process inherits the service's own limits. */
    resourceLimits: z
        .object({
            memory: z.string().nullable(),
            cpu: z.string().nullable(),
        })
        .nullable(),
})
export type ServiceComponentProcess = z.output<
    typeof serviceComponentProcessSchema
>

export const serviceComponentPortMappingSchema = z.object({
    name: z.string().nullable(),
    containerPort: z.number().int().min(1).max(65535),
    hostPort: z.number().int().min(1).max(65535).nullable(),
    protocol: z.enum(['tcp', 'udp']),
})
export type ServiceComponentPortMapping = z.output<
    typeof serviceComponentPortMappingSchema
>

export const serviceComponentContainerSchema =
    serviceHealthContainerSchema.extend({
        ports: z.array(
            z.object({
                containerPort: z.number().int().min(1).max(65535),
                hostPort: z.number().int().min(1).max(65535).nullable(),
                protocol: z.enum(['tcp', 'udp']),
            })
        ),
    })
export type ServiceComponentContainer = z.output<
    typeof serviceComponentContainerSchema
>

export const serviceComponentsViewSchema = z.object({
    serviceId: z.uuid(),
    /** The process list the service row records; empty when it records none. */
    processes: z.array(serviceComponentProcessSchema),
    /** False when the runner starts the image's own command as one implicit process. */
    processesDeclared: z.boolean(),
    portMappings: z.array(serviceComponentPortMappingSchema),
    /** The service's primary container port; null when it declares none. */
    primaryPort: z.number().int().nullable(),
    desiredReplicas: z.number().int().nonnegative(),
    containers: z.array(serviceComponentContainerSchema),
    /**
     * What the runtime can attribute: containers belong to the SERVICE. It reports processes
     * per container, never per declared process name, so no row names a process.
     */
    association: z.literal('service'),
    notChecked: z.array(z.enum(['containers'])),
    denied: z.array(z.enum(['containers'])),
    generatedAt: z.string(),
})
export type ServiceComponentsView = z.output<typeof serviceComponentsViewSchema>

// ─── Procedures ─────────────────────────────────────────────────────────────

const serviceHealthOps = standard.zod(serviceHealthViewSchema, 'serviceHealth')
const serviceComponentsOps = standard.zod(
    serviceComponentsViewSchema,
    'serviceHealthComponents'
)

export const serviceHealthViewContract = serviceHealthOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary(
        'Declared health check, current container health and recent outcomes'
    )
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}/health`)
    )
    .output(serviceHealthViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceHealthComponentsContract = serviceComponentsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .summary('Processes, port mappings and containers of a service')
    .input((b) =>
        b.params(
            (p) => p`/services/${p('serviceId', serviceIdSchema)}/components`
        )
    )
    .output(serviceComponentsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceHealthContract = oc.router({
    health: serviceHealthViewContract,
    components: serviceHealthComponentsContract,
})

export type ServiceHealthContract = typeof serviceHealthContract
