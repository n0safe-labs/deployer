import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    autoSleepScheduleSchema,
    imageAutoUpdateActionSchema,
    imageAutoUpdatePolicySchema,
    imageAutoUpdateStatusSchema,
    securityScanSeveritySchema,
    serviceProcessSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    backupCopyCountsSchema,
    backupCopySourceSchema,
    backupDestinationStatusSchema,
    backupDrillResultSchema,
    backupEncryptionStateSchema,
    backupEncryptionStatusSchema,
    backupRemoteStateSchema,
    serviceVolumePruneResultSchema,
} from '@deployer/runtime-contracts'

import { projectAckSchema } from '../projects/service-schemas'
import { releaseStatusSchema } from '../releases/board'

import { serviceIdSchema } from './services'

/**
 * Service runtime — the dashboard's `/services/[serviceId]/runtime` tab.
 *
 * ── WHAT THE SERVICE ROW ACTUALLY STORES ────────────────────────────────────
 * `replicas`, `resourceLimits` (limits and reservations), `restartPolicy`,
 * `builderConfig.startCommand` / `builderConfig.gracefulShutdownSeconds`, the full
 * `healthCheck*` probe definition, `deploymentRetention`, `processes` and `portMappings`.
 * `overview` reads those from the project service; nothing here is synthesised.
 *
 * ── ADVANCED SCHEDULING ─────────────────────────────────────────────────────
 * FEAT-045 stores the scheduler's own knobs in `builderConfig`, exactly where the
 * runtime already reads them: `placement` (swarm constraint strings + spread
 * strategy), `updateConfig` (swarm updateConfig) and `gracefulShutdownSeconds`
 * (the runner's `stopGraceSeconds`). The save body exposes them as first-class
 * fields so a form never hand-writes `builderConfig`.
 *
 * ── PLACEMENT: STORED FILTERS, HONEST ELIGIBILITY ───────────────────────────
 * `placement` returns real fleet nodes plus the stored constraints. Eligibility is
 * computed only when every stored constraint can be evaluated against the labels
 * the fleet reports; an unreadable constraint leaves it `null` rather than
 * inventing a verdict. Persistent volumes are the runtime's business: the
 * `volumes`/`backups` procedures below forward the runtime's named-volume store,
 * never the fleet's node-wide volume list.
 *
 * ── SCALE IS FORWARDED, RESTART IS COMPOSED ─────────────────────────────────
 * The runtime contract has `deployment.scale` (service id + replica count), so that
 * one is forwarded. It has no service-level restart procedure, and `deployment.retry`
 * only re-runs a FAILED or CANCELLED deployment, so it cannot restart the last
 * successful one. `deployment.rollback` does replay a sealed release without
 * rebuilding, so `restart` lists this service's latest successful deployment and
 * asks the runtime to roll back to it. The runtime still owns the access check and
 * the refusal; when there is no successful release the BFF answers a conflict
 * instead of queueing a build that would not be the release the operator restarted.
 * `applyEnvironmentChanges` is that same replay narrowed to one environment: it asks
 * `redeployStatus` which successful release is in force there, then rolls it back to
 * itself so the saved env values are resolved fresh. No build runs either way. It
 * inherits exactly the rollback path's checks (service access, the rollback state
 * machine, the sealed manifest and recorded image, project deployment capacity) and
 * adds none; approval and freeze gates are not part of that path, so neither
 * procedure promises them.
 *
 * Every exported symbol is prefixed `serviceRuntime…` so `index.ts` can `export *`
 * without collisions.
 */

// ─── Sources ────────────────────────────────────────────────────────────────

export const serviceRuntimeOverviewSourceSchema = z.enum(['service'])
export type ServiceRuntimeOverviewSource = z.output<
    typeof serviceRuntimeOverviewSourceSchema
>

export const serviceRuntimePlacementSourceSchema = z.enum(['nodes'])
export type ServiceRuntimePlacementSource = z.output<
    typeof serviceRuntimePlacementSourceSchema
>

// ─── Advanced scheduling ────────────────────────────────────────────────────

/**
 * A scheduler constraint is the runner's own filter string, e.g.
 * `node.labels.zone == eu-west` or `node.role != manager`. The screen edits one
 * per line; the bounds are the same ones the saved-config schema enforces.
 */
export const serviceRuntimePlacementConstraintSchema = z
    .string()
    .min(1)
    .max(300)

/**
 * Where the scheduler may place this service's tasks.
 *
 * `constraints` may be empty (no filter). `strategy: 'spread'` balances tasks
 * across the matching nodes; `'none'` keeps the scheduler's default packing.
 * Omitting the whole object from a save keeps the stored placement.
 */
export const serviceRuntimePlacementConfigSchema = z.object({
    /** At most 20 filters: enough for a real placement policy, bounded. */
    constraints: z.array(serviceRuntimePlacementConstraintSchema).max(20),
    strategy: z.enum(['spread', 'none']).optional(),
})
export type ServiceRuntimePlacementConfig = z.output<
    typeof serviceRuntimePlacementConfigSchema
>

/**
 * How a scheduler-backed runner replaces running tasks (`swarm updateConfig`).
 * Every key is optional; an omitted key falls back to the engine's default.
 * Sending the object replaces the stored update config, so clearing a field
 * clears the override.
 *
 * `delayMs` and `monitorMs` are milliseconds, as the runner schema stores them.
 * `maxFailureRatio` is a fraction: 0.25 cancels after a quarter of the tasks fail.
 */
export const serviceRuntimeUpdateConfigSchema = z.object({
    /** Tasks replaced at once; never more than the service's replica ceiling. */
    parallelism: z.number().int().min(1).max(100).optional(),
    /** Wait between replacing two tasks (0-3,600,000 ms, i.e. up to one hour). */
    delayMs: z.number().int().min(0).max(3_600_000).optional(),
    /** How long a replaced task must stay up before the next one moves. */
    monitorMs: z.number().int().min(0).max(3_600_000).optional(),
    order: z.enum(['stop-first', 'start-first']).optional(),
    failureAction: z.enum(['pause', 'continue', 'rollback']).optional(),
    /** Fraction of tasks that may fail before `failureAction` fires (0-1). */
    maxFailureRatio: z.number().min(0).max(1).optional(),
})
export type ServiceRuntimeUpdateConfig = z.output<
    typeof serviceRuntimeUpdateConfigSchema
>

/** The stored placement as the screen shows it; `null` strategy means "default". */
export const serviceRuntimeStoredPlacementSchema = z.object({
    constraints: z.array(z.string()),
    strategy: z.enum(['spread', 'none']).nullable(),
})
export type ServiceRuntimeStoredPlacement = z.output<
    typeof serviceRuntimeStoredPlacementSchema
>

/** The stored update config, with `null` for every key the runner defaults. */
export const serviceRuntimeStoredUpdateConfigSchema = z.object({
    parallelism: z.number().int().nullable(),
    delayMs: z.number().int().nullable(),
    monitorMs: z.number().int().nullable(),
    order: z.enum(['stop-first', 'start-first']).nullable(),
    failureAction: z.enum(['pause', 'continue', 'rollback']).nullable(),
    maxFailureRatio: z.number().nullable(),
})
export type ServiceRuntimeStoredUpdateConfig = z.output<
    typeof serviceRuntimeStoredUpdateConfigSchema
>

/**
 * The advanced-scheduling block the Runtime tab edits. `stopGraceSeconds` is the
 * runner's stop grace, stored as `builderConfig.gracefulShutdownSeconds` (the key
 * the deployment resolver reads); it is `null` when the row sets none.
 */
export const serviceRuntimeSchedulingSchema = z.object({
    placement: serviceRuntimeStoredPlacementSchema,
    updateConfig: serviceRuntimeStoredUpdateConfigSchema,
    stopGraceSeconds: z.number().int().nullable(),
})
export type ServiceRuntimeScheduling = z.output<
    typeof serviceRuntimeSchedulingSchema
>

// ─── Overview ───────────────────────────────────────────────────────────────

export const serviceRuntimeResourcesSchema = z.object({
    /** Cores. Null means no limit. */
    cpuLimit: z.number().nullable(),
    /** MiB. Null means no limit. */
    memoryLimitMiB: z.number().nullable(),
    /** Cores. Null means nothing is reserved. */
    cpuReservation: z.number().nullable(),
    /** MiB. Null means nothing is reserved. */
    memoryReservationMiB: z.number().nullable(),
})
export type ServiceRuntimeResources = z.output<
    typeof serviceRuntimeResourcesSchema
>

export const serviceRuntimeRestartSchema = z.object({
    /** Null means the runner's own default. */
    condition: z.enum(['none', 'on-failure', 'any']).nullable(),
    maxAttempts: z.number().int().nonnegative().nullable(),
    delaySeconds: z.number().nonnegative().nullable(),
})
export type ServiceRuntimeRestart = z.output<typeof serviceRuntimeRestartSchema>

export const serviceRuntimeProcessSchema = z.object({
    /** Replaces the image command; null keeps it. */
    startCommand: z.string().nullable(),
    /** Seconds a stopping task gets before the engine kills it. */
    gracefulShutdownSeconds: z.number().int().nonnegative().nullable(),
})
export type ServiceRuntimeProcess = z.output<typeof serviceRuntimeProcessSchema>

export const serviceRuntimeStrategyModeSchema = z.enum([
    'rolling',
    'recreate',
    'blue-green',
    'canary',
])

export const serviceRuntimeStrategySchema = z.object({
    /** The service default; an environment override below wins at deploy time. */
    mode: serviceRuntimeStrategyModeSchema,
    options: z.object({
        progressDeadlineSeconds: z.number().int().nullable(),
        drainSeconds: z.number().int().nullable(),
        canaryPauseSeconds: z.number().int().nullable(),
        /** New-version traffic share while both versions are live (1-99). */
        canaryWeight: z.number().int().nullable(),
        maxUnavailable: z.number().int().nullable(),
        maxSurge: z.number().int().nullable(),
    }),
    /** Environment name → mode. Empty when no environment differs. */
    perEnvironment: z.record(z.string(), serviceRuntimeStrategyModeSchema),
})
export type ServiceRuntimeStrategy = z.output<
    typeof serviceRuntimeStrategySchema
>

/**
 * A local sleep window for previews. While local time is inside it the sweeper
 * sleeps the preview on its next pass; outside it the idle timeout applies.
 * Overnight windows (`start > end`) span midnight and `days` names the local
 * day the window STARTS. `days` are ISO-8601 weekdays: 1 = Monday … 7 = Sunday.
 */
export const serviceRuntimeAutoSleepScheduleSchema = autoSleepScheduleSchema
export type ServiceRuntimeAutoSleepSchedule = z.output<
    typeof serviceRuntimeAutoSleepScheduleSchema
>

/**
 * Scale-to-zero policy for previews. `idleSeconds: null` means the platform
 * default; `enabled: false` keeps the workload warm. `schedule: null` means no
 * sleep window; in a per-environment entry it clears the inherited service
 * window. `applyTo: 'all'` also sleeps each stable environment's newest
 * successful release; absent keeps the preview-only default.
 */
export const serviceRuntimeAutoSleepPolicySchema = z.object({
    enabled: z.boolean(),
    idleSeconds: z.number().int().positive().nullable(),
    schedule: serviceRuntimeAutoSleepScheduleSchema.nullable(),
    applyTo: z.enum(['previews', 'all']),
})
export type ServiceRuntimeAutoSleepPolicy = z.output<
    typeof serviceRuntimeAutoSleepPolicySchema
>

/**
 * A per-environment override. `applyTo: null` inherits the service scope, which
 * matters because a deploy merges this object field by field.
 */
export const serviceRuntimeAutoSleepOverrideSchema = z.object({
    enabled: z.boolean(),
    idleSeconds: z.number().int().positive().nullable(),
    schedule: serviceRuntimeAutoSleepScheduleSchema.nullable(),
    applyTo: z.enum(['previews', 'all']).nullable(),
})
export type ServiceRuntimeAutoSleepOverride = z.output<
    typeof serviceRuntimeAutoSleepOverrideSchema
>

/**
 * The save form of a policy: the idle window, schedule and applyTo are
 * optional. An omitted or `null` schedule clears the stored window; an omitted
 * `applyTo` keeps the platform's preview-only default.
 */
const serviceRuntimeAutoSleepPolicyInputSchema =
    serviceRuntimeAutoSleepPolicySchema.partial({
        idleSeconds: true,
        schedule: true,
        applyTo: true,
    })

export const serviceRuntimeAutoSleepSchema = z.object({
    /** The service default; an environment override below wins at deploy time. */
    policy: serviceRuntimeAutoSleepPolicySchema,
    /** Environment name → override. Empty when no environment differs. */
    perEnvironment: z.record(z.string(), serviceRuntimeAutoSleepOverrideSchema),
})
export type ServiceRuntimeAutoSleep = z.output<
    typeof serviceRuntimeAutoSleepSchema
>

/**
 * Horizontal autoscaling policy. It is service-level (not per environment);
 * the runtime samples every running task of the newest successful release and
 * moves the swarm service's desired count within the bounds. `null` targets
 * mean "do not use that signal". Only an active swarm can honour it; every
 * other runner reports it unsupported.
 */
export const serviceRuntimeAutoscalingSchema = z.object({
    enabled: z.boolean(),
    minReplicas: z.number().int().min(0).max(100),
    maxReplicas: z.number().int().min(1).max(100),
    targetCpuPercent: z.number().positive().max(100).nullable(),
    targetMemoryPercent: z.number().positive().max(100).nullable(),
    cooldownSeconds: z.number().int().nonnegative().max(86_400),
})
export type ServiceRuntimeAutoscaling = z.output<
    typeof serviceRuntimeAutoscalingSchema
>

/**
 * FEAT-067: the service-level image-scan gate stored in `builderConfig.securityScan`.
 * A release builds an image, scans it, and compares the severities found with
 * `severityThreshold`; `failOnScannerError` decides what an unusable scanner means.
 */
export const serviceRuntimeSecurityScanSchema = z.object({
    enabled: z.boolean(),
    severityThreshold: securityScanSeveritySchema,
    failOnScannerError: z.boolean(),
})
export type ServiceRuntimeSecurityScan = z.output<
    typeof serviceRuntimeSecurityScanSchema
>

/**
 * FEAT-069: per-service auto-update for a prebuilt container image.
 *
 * `policy` is the stored `builderConfig.autoUpdate` object; `status` is the
 * last check the runtime recorded. `supported` is false for a service whose
 * source is not a prebuilt image — the panel then shows the limitation rather
 * than offering a control that would never deploy.
 */
export const serviceRuntimeImageAutoUpdateStatusSchema =
    imageAutoUpdateStatusSchema
export type ServiceRuntimeImageAutoUpdateStatus = z.output<
    typeof serviceRuntimeImageAutoUpdateStatusSchema
>

export const serviceRuntimeImageAutoUpdateSchema = z.object({
    policy: imageAutoUpdatePolicySchema,
    status: serviceRuntimeImageAutoUpdateStatusSchema,
    supported: z.boolean(),
    /** The configured image tag, or null when the source is not an image. */
    sourceImage: z.string().nullable(),
})
export type ServiceRuntimeImageAutoUpdate = z.output<
    typeof serviceRuntimeImageAutoUpdateSchema
>

export const serviceRuntimeImageAutoUpdateActionSchema =
    imageAutoUpdateActionSchema

export const serviceRuntimeHealthCheckSchema = z.object({
    path: z.string().nullable(),
    intervalSeconds: z.number().int().nullable(),
    timeoutSeconds: z.number().int().nullable(),
    retries: z.number().int().nullable(),
    method: z.enum(['GET', 'HEAD', 'POST']).nullable(),
    scheme: z.enum(['http', 'https']).nullable(),
    host: z.string().nullable(),
    /** Probe port; null means the service's own `port`. */
    port: z.number().int().nullable(),
    startPeriodSeconds: z.number().int().nullable(),
    /** Required HTTP status; null means "any 2xx". */
    expectedStatus: z.number().int().nullable(),
    /** Required substring of the response body. */
    expectedText: z.string().nullable(),
    /** A shell command run inside the container instead of an HTTP probe. */
    command: z.string().nullable(),
})
export type ServiceRuntimeHealthCheck = z.output<
    typeof serviceRuntimeHealthCheckSchema
>

export const serviceRuntimeRetentionSchema = z.object({
    maxSuccessfulDeployments: z.number().nullable(),
    maxImages: z.number().nullable(),
    keepArtifacts: z.boolean().nullable(),
    autoCleanup: z.boolean().nullable(),
    cleanupSchedule: z.string().nullable(),
})
export type ServiceRuntimeRetention = z.output<
    typeof serviceRuntimeRetentionSchema
>

// The declared-process row is the entity's: a name, role, command, per-process environment,
// health probe and limits are stored by the owning service. Fields the entity marks optional
// are `null` on the screen (the editor edits a whole row), so the two cannot drift apart.
const declaredProcessShape = serviceProcessSchema.shape
const declaredProcessHealthCheckShape =
    declaredProcessShape.healthCheck.unwrap().shape
const declaredProcessResourceLimitsShape =
    declaredProcessShape.resourceLimits.unwrap().shape

export const serviceRuntimeDeclaredProcessHealthCheckSchema = z.object({
    /** A shell command run inside the process's container; required when a probe is declared. */
    command: declaredProcessHealthCheckShape.command,
    intervalSeconds: declaredProcessHealthCheckShape.intervalSeconds
        .unwrap()
        .nullable(),
    timeoutSeconds: declaredProcessHealthCheckShape.timeoutSeconds
        .unwrap()
        .nullable(),
    retries: declaredProcessHealthCheckShape.retries.unwrap().nullable(),
    startPeriodSeconds: declaredProcessHealthCheckShape.startPeriodSeconds
        .unwrap()
        .nullable(),
})
export type ServiceRuntimeDeclaredProcessHealthCheck = z.output<
    typeof serviceRuntimeDeclaredProcessHealthCheckSchema
>

export const serviceRuntimeDeclaredProcessResourceLimitsSchema = z.object({
    /** Cores, in the service's string quantity form. */
    cpu: declaredProcessResourceLimitsShape.cpu.unwrap().nullable(),
    /** A memory quantity such as `512m` or `1g`. */
    memory: declaredProcessResourceLimitsShape.memory.unwrap().nullable(),
})
export type ServiceRuntimeDeclaredProcessResourceLimits = z.output<
    typeof serviceRuntimeDeclaredProcessResourceLimitsSchema
>

export const serviceRuntimeDeclaredProcessSchema = z.object({
    name: declaredProcessShape.name,
    role: declaredProcessShape.role,
    command: declaredProcessShape.command.unwrap().nullable(),
    replicas: declaredProcessShape.replicas,
    environmentVariables: declaredProcessShape.environmentVariables
        .unwrap()
        .default({}),
    healthCheck: serviceRuntimeDeclaredProcessHealthCheckSchema.nullable(),
    resourceLimits:
        serviceRuntimeDeclaredProcessResourceLimitsSchema.nullable(),
})
export type ServiceRuntimeDeclaredProcess = z.output<
    typeof serviceRuntimeDeclaredProcessSchema
>

export const serviceRuntimePortMappingSchema = z.object({
    name: z.string().nullable(),
    containerPort: z.number().int(),
    hostPort: z.number().int().nullable(),
    protocol: z.enum(['tcp', 'udp']),
})
export type ServiceRuntimePortMapping = z.output<
    typeof serviceRuntimePortMappingSchema
>

export const serviceRuntimeOverviewSchema = z.object({
    service: z.object({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        port: z.number().int().nullable(),
    }),
    replicas: z.number().int(),
    resources: serviceRuntimeResourcesSchema,
    restartPolicy: serviceRuntimeRestartSchema,
    /** The rollout sequence the next release uses (environment overrides applied later). */
    deploymentStrategy: serviceRuntimeStrategySchema,
    /** FEAT-045: the stored placement, swarm update config and stop grace. */
    scheduling: serviceRuntimeSchedulingSchema,
    /** The scale-to-zero policy the next release uses. */
    autoSleep: serviceRuntimeAutoSleepSchema,
    /** The service-level horizontal autoscaling policy. */
    autoscaling: serviceRuntimeAutoscalingSchema,
    /** The image-scan gate the next release applies after its build. */
    securityScan: serviceRuntimeSecurityScanSchema,
    /** FEAT-069: the prebuilt-image auto-update policy and last check. */
    imageAutoUpdate: serviceRuntimeImageAutoUpdateSchema,
    process: serviceRuntimeProcessSchema,
    healthCheck: serviceRuntimeHealthCheckSchema,
    /** Null when no retention policy is stored. */
    retention: serviceRuntimeRetentionSchema.nullable(),
    /** Empty when the service records no multi-process list. */
    processes: z.array(serviceRuntimeDeclaredProcessSchema),
    /** Empty when the service declares only its primary port. */
    portMappings: z.array(serviceRuntimePortMappingSchema),
    notChecked: z.array(serviceRuntimeOverviewSourceSchema),
    denied: z.array(serviceRuntimeOverviewSourceSchema),
    generatedAt: z.string(),
})
export type ServiceRuntimeOverview = z.output<
    typeof serviceRuntimeOverviewSchema
>

const serviceRuntimeOverviewOps = standard.zod(
    serviceRuntimeOverviewSchema,
    'serviceRuntimeOverview'
)

export const serviceRuntimeOverviewContract = serviceRuntimeOverviewOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}/runtime`)
    )
    .output(serviceRuntimeOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Placement ──────────────────────────────────────────────────────────────

export const serviceRuntimePlacementNodeSchema = z.object({
    id: z.string(),
    /** Display name: hostname, or the engine id when the hostname is blank. */
    name: z.string(),
    role: z.enum(['manager', 'worker', 'none']),
    labels: z.record(z.string(), z.string()),
    /** Drained, paused and down nodes take no new tasks. */
    schedulable: z.boolean(),
    /**
     * Whether this node satisfies the service's stored placement constraints.
     * `null` when a stored constraint cannot be evaluated against the labels the
     * fleet reports (engine labels, platform facts); the screen renders
     * "not reported" instead of inventing a verdict.
     */
    eligible: z.boolean().nullable(),
})
export type ServiceRuntimePlacementNode = z.output<
    typeof serviceRuntimePlacementNodeSchema
>

export const serviceRuntimePlacementSchema = z.object({
    serviceId: z.string(),
    nodes: z.array(serviceRuntimePlacementNodeSchema),
    /** The constraints stored in `builderConfig.placement` (empty = no filter). */
    constraints: z.array(z.string()),
    /** `strategy: 'spread'` balances across nodes; null keeps the default packing. */
    strategy: z.enum(['spread', 'none']).nullable(),
    /**
     * True: the save contract stores placement in `builderConfig.placement`, so
     * this read is a real filter rather than an annotation.
     */
    constraintsServed: z.boolean(),
    notChecked: z.array(serviceRuntimePlacementSourceSchema),
    denied: z.array(serviceRuntimePlacementSourceSchema),
    generatedAt: z.string(),
})
export type ServiceRuntimePlacement = z.output<
    typeof serviceRuntimePlacementSchema
>

const serviceRuntimePlacementOps = standard.zod(
    serviceRuntimePlacementSchema,
    'serviceRuntimePlacement'
)

export const serviceRuntimePlacementContract = serviceRuntimePlacementOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/runtime/placement`
        )
    )
    .output(serviceRuntimePlacementSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Save ───────────────────────────────────────────────────────────────────

/**
 * The editable subset of the service row. Configs are forwarded as a PATCH: a key
 * left out keeps its stored value, so an untouched field is never wiped.
 */
export const serviceRuntimeSaveBodySchema = z.object({
    replicas: z.number().int().min(0).max(100).optional(),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    /** Numbers for the screen; the BFF writes the service's string quantities. */
    resources: serviceRuntimeResourcesSchema.partial().optional(),
    restartPolicy: serviceRuntimeRestartSchema.partial().optional(),
    /**
     * The complete declared-process list. Omit to keep what is stored, or send `[]` to
     * clear it and fall back to the image's single implicit process.
     */
    processes: z.array(serviceRuntimeDeclaredProcessSchema).optional(),
    /**
     * FEAT-045: scheduler placement. Omit to keep the stored placement; send
     * `{ constraints: [], strategy: 'none' }` to clear it.
     */
    placement: serviceRuntimePlacementConfigSchema.optional(),
    /**
     * FEAT-045: swarm update config. Omit to keep the stored object; the object
     * you send replaces it, so an omitted key clears that override.
     */
    updateConfig: serviceRuntimeUpdateConfigSchema.optional(),
    /**
     * FEAT-045: seconds a stopping task gets before the engine kills it. Stored as
     * `builderConfig.gracefulShutdownSeconds`, which is the key the deployment
     * resolver reads into the runner's `stopGraceSeconds`. Omit to keep it; when
     * both this and `builderConfig.gracefulShutdownSeconds` are sent, this wins.
     */
    stopGraceSeconds: z.number().int().min(0).max(600).optional(),
    builderConfig: z
        .object({
            startCommand: z.string().optional(),
            gracefulShutdownSeconds: z
                .number()
                .int()
                .min(0)
                .max(600)
                .optional(),
            /** The service-level rollout sequence. */
            strategy: serviceRuntimeStrategyModeSchema.optional(),
            strategyOptions: z
                .object({
                    progressDeadlineSeconds: z
                        .number()
                        .int()
                        .positive()
                        .optional(),
                    drainSeconds: z.number().int().nonnegative().optional(),
                    canaryPauseSeconds: z
                        .number()
                        .int()
                        .nonnegative()
                        .optional(),
                    canaryWeight: z.number().int().min(1).max(99).optional(),
                    maxUnavailable: z.number().int().nonnegative().optional(),
                    maxSurge: z.number().int().nonnegative().optional(),
                })
                .optional(),
            environmentStrategies: z
                .record(z.string(), serviceRuntimeStrategyModeSchema)
                .optional(),
            /** The service's scale-to-zero policy. Omit to keep it unchanged. */
            autoSleep: serviceRuntimeAutoSleepPolicyInputSchema.optional(),
            /** Per-environment overrides; an empty object clears them. */
            environmentAutoSleep: z
                .record(z.string(), serviceRuntimeAutoSleepPolicyInputSchema)
                .optional(),
            /** The complete service-level autoscaling policy. */
            autoscaling: serviceRuntimeAutoscalingSchema.optional(),
            /** FEAT-067: the image-scan gate. Omit to keep the stored policy. */
            securityScan: serviceRuntimeSecurityScanSchema.optional(),
            /** FEAT-069: the prebuilt-image auto-update policy. */
            imageAutoUpdate: imageAutoUpdatePolicySchema.optional(),
        })
        .optional(),
})
export type ServiceRuntimeSaveBody = z.input<
    typeof serviceRuntimeSaveBodySchema
>

const serviceRuntimeSaveOps = standard.zod(
    projectAckSchema,
    'serviceRuntimeSave'
)

export const serviceRuntimeSaveContract = serviceRuntimeSaveOps
    .patch({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params(
                (p) => p`/services/${p('serviceId', serviceIdSchema)}/runtime`
            )
            .body(serviceRuntimeSaveBodySchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Scale ──────────────────────────────────────────────────────────────────

export const serviceRuntimeScaleResultSchema = z.object({
    serviceId: z.string(),
    serviceName: z.string(),
    /** Requested replica count (the swarm service's desired state). */
    replicas: z.number().int().min(0),
    /** Tasks the engine reports as running right after the scale call. */
    runningReplicas: z.number().int().min(0),
    message: z.string(),
})
export type ServiceRuntimeScaleResult = z.output<
    typeof serviceRuntimeScaleResultSchema
>

// ─── Preview sleep / wake ────────────────────────────────────────────────────

export const serviceRuntimePreviewTargetSchema = z.object({
    /** The environment to act on; absent means the latest success of any environment. */
    environment: z.string().min(1).max(128).optional(),
})
export type ServiceRuntimePreviewTarget = z.input<
    typeof serviceRuntimePreviewTargetSchema
>

export const serviceRuntimeWakeResultSchema = z.object({
    deploymentId: z.string(),
    status: z.string(),
    message: z.string(),
})
export type ServiceRuntimeWakeResult = z.output<
    typeof serviceRuntimeWakeResultSchema
>

/**
 * Sleeping stops the newest successful deployment in the named environment.
 *
 * The environment is required: an omitted target used to mean "newest
 * successful deployment in any environment", which could stop production from a
 * preview action. Production additionally needs an explicit confirmation.
 */
export const serviceRuntimeSleepTargetSchema = z.object({
    environment: z.string().trim().min(1).max(128),
    confirmProduction: z.boolean().optional(),
})
export type ServiceRuntimeSleepTarget = z.output<
    typeof serviceRuntimeSleepTargetSchema
>

const serviceRuntimeSleepOps = standard.zod(
    projectAckSchema,
    'serviceRuntimeSleep'
)
export const serviceRuntimeSleepContract = serviceRuntimeSleepOps
    .patch({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/preview/sleep`
            )
            .body(serviceRuntimeSleepTargetSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRuntimeWakeOps = standard.zod(
    serviceRuntimeWakeResultSchema,
    'serviceRuntimeWake'
)
export const serviceRuntimeWakeContract = serviceRuntimeWakeOps
    .create()
    .path('/services/{serviceId}/runtime/preview/wake')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/preview/wake`
            )
            .body(serviceRuntimePreviewTargetSchema)
    )
    .output(serviceRuntimeWakeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRuntimeScaleOps = standard.zod(
    serviceRuntimeScaleResultSchema,
    'serviceRuntimeScale'
)

export const serviceRuntimeScaleContract = serviceRuntimeScaleOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/scale`
            )
            .body(z.object({ replicas: z.number().int().min(0).max(100) }))
    )
    .output(serviceRuntimeScaleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Restart ────────────────────────────────────────────────────────────────

/**
 * A restart queues a NEW release from the service's last successful one. It does not
 * rebuild: the runtime replays the release's sealed manifest and recorded image, which
 * is what makes the restarted service the same artifact the operator saw succeed.
 */
export const serviceRuntimeRestartResultSchema = z.object({
    /** The release this restart queued; the screen opens it next. */
    releaseId: z.string(),
    /** The new release's status right after the runtime accepted it. */
    status: releaseStatusSchema,
    message: z.string(),
})
export type ServiceRuntimeRestartResult = z.output<
    typeof serviceRuntimeRestartResultSchema
>

const serviceRuntimeRestartOps = standard.zod(
    serviceRuntimeRestartResultSchema,
    'serviceRuntimeRestart'
)

export const serviceRuntimeRestartContract = serviceRuntimeRestartOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/restart`
            )
            // The service id is the whole input. Declaring the empty body keeps the
            // input from being seeded by the output schema (the runtime retry
            // contract documents the same trap).
            .body(z.object({}))
    )
    .output(serviceRuntimeRestartResultSchema)
    .errors((e) => [
        // 409 when the service has no successful release to redeploy; a runtime
        // refusal (403, 409 from the state machine, a pruned image) passes through.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── Apply saved environment changes ────────────────────────────────────────

/**
 * Apply the environment variables saved for ONE project environment now.
 *
 * This is the restart replay, scoped to an environment: the runtime's
 * `redeployStatus` read resolves the environment and names the successful
 * deployment in force for it, then `rollback` replays that sealed release with
 * its recorded image. Env values are resolved fresh from the store when the
 * release is replayed, so the saved values take effect without a rebuild.
 *
 * It reuses the same `deployment.rollback` replay path as `restart`, so it
 * inherits exactly that path's checks — service access, the rollback state
 * machine, the sealed manifest and recorded image, and the project's deployment
 * capacity — and adds no bypass of its own. Approval and freeze gates are NOT
 * part of the rollback path today, so this procedure does not promise them;
 * adding them there is the runtime's call. An environment the runtime cannot
 * compare (`needed: null`, e.g. a preview with no sealed plan) or that has no
 * successful release to replay is a conflict here, never a fresh build.
 */
export const serviceRuntimeApplyEnvironmentChangesResultSchema = z.object({
    /** The release this apply queued; the screen opens it next. */
    releaseId: z.string(),
    status: releaseStatusSchema,
    /** The project environment whose release was redeployed. */
    environment: z.string(),
    /** How many environment-variable keys differed from the release in force. */
    affectedKeys: z.number().int().nonnegative(),
    message: z.string(),
})
export type ServiceRuntimeApplyEnvironmentChangesResult = z.output<
    typeof serviceRuntimeApplyEnvironmentChangesResultSchema
>

/**
 * The environment to apply. The runtime's `redeployStatus` takes the same
 * free-form reference the trigger does, so this accepts a project environment
 * id, a slug or a name — as long as it is not empty.
 */
export const serviceRuntimeApplyEnvironmentChangesBodySchema = z.object({
    environmentId: z.string().min(1),
})

const serviceRuntimeApplyEnvironmentChangesOps = standard.zod(
    serviceRuntimeApplyEnvironmentChangesResultSchema,
    'serviceRuntimeApplyEnvironmentChanges'
)

export const serviceRuntimeApplyEnvironmentChangesContract =
    serviceRuntimeApplyEnvironmentChangesOps
        .create()
        .summary(
            'Redeploy the release in force to apply saved environment changes (no build)'
        )
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/apply-environment-changes`
                )
                .body(serviceRuntimeApplyEnvironmentChangesBodySchema)
        )
        .output(serviceRuntimeApplyEnvironmentChangesResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ─── Image auto-update ──────────────────────────────────────────────────────

export const serviceRuntimeCheckImageUpdateResultSchema = z.object({
    serviceId: z.string(),
    status: serviceRuntimeImageAutoUpdateStatusSchema,
    message: z.string(),
})
export type ServiceRuntimeCheckImageUpdateResult = z.output<
    typeof serviceRuntimeCheckImageUpdateResultSchema
>

const serviceRuntimeCheckImageUpdateOps = standard.zod(
    serviceRuntimeCheckImageUpdateResultSchema,
    'serviceRuntimeCheckImageUpdate'
)

/**
 * Resolve the configured image tag NOW and record the outcome. A changed tag
 * queues a normal deployment (scanned like any other release); an unchanged one
 * records `unchanged`. The policy itself is not bypassed: an unsupported
 * source or a failed registry read is recorded as such, never as an update.
 */
export const serviceRuntimeCheckImageUpdateContract =
    serviceRuntimeCheckImageUpdateOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/image-auto-update/check`
                )
                .body(z.object({}))
        )
        .output(serviceRuntimeCheckImageUpdateResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ─── Image update comparison (read-only) ────────────────────────────────────

/**
 * E10: the read-only comparison the runtime page shows — the configured image
 * tag resolved now against the digest the deployment in force recorded. The
 * runtime queues nothing and writes no status for this read; `unknown`
 * carries the honest reason (no prebuilt image, no successful deployment, no
 * recorded digest, registry failure) instead of a guessed verdict.
 */
export const serviceRuntimeImageUpdateVerdictSchema = z.enum([
    'current',
    'update_available',
    'unknown',
])
export type ServiceRuntimeImageUpdateVerdict = z.output<
    typeof serviceRuntimeImageUpdateVerdictSchema
>

export const serviceRuntimeImageUpdateSourceSchema = z.enum([
    'registry',
    'pinned_reference',
    'none',
])
export type ServiceRuntimeImageUpdateSource = z.output<
    typeof serviceRuntimeImageUpdateSourceSchema
>

export const serviceRuntimeImageUpdateSchema = z.object({
    serviceId: z.string(),
    image: z.string().nullable(),
    runningDigest: z.string().nullable(),
    registryDigest: z.string().nullable(),
    verdict: serviceRuntimeImageUpdateVerdictSchema,
    source: serviceRuntimeImageUpdateSourceSchema,
    reason: z.string().nullable(),
    checkedAt: z.string(),
})
export type ServiceRuntimeImageUpdate = z.output<
    typeof serviceRuntimeImageUpdateSchema
>

const serviceRuntimeImageUpdateOps = standard.zod(
    serviceRuntimeImageUpdateSchema,
    'serviceRuntimeImageUpdate'
)

export const serviceRuntimeImageUpdateContract = serviceRuntimeImageUpdateOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/runtime/image-update`
        )
    )
    .output(serviceRuntimeImageUpdateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Persistent volumes and their backups ───────────────────────────────────

/**
 * One named Docker volume the runtime attributes to this service. The runtime
 * owns the naming rules (`deployer-storage-<serviceId12>-<environment>` and the
 * `deployer.service_id` label), so the BFF forwards its answer unchanged instead
 * of listing the fleet's node-wide volumes.
 */
export const serviceRuntimeVolumeSchema = z.object({
    name: z.string(),
    driver: z.string().nullable(),
    createdAt: z.string().nullable(),
    /** The engine's own volume size when it reports one. */
    sizeBytes: z.number().int().nonnegative().nullable(),
    environment: z.string().nullable(),
    /** How the runtime attributed the volume: platform name or explicit label. */
    ownership: z.enum(['name', 'label']),
    /** Null when the runtime could not list running containers. */
    inUse: z.boolean().nullable(),
})
export type ServiceRuntimeVolume = z.output<typeof serviceRuntimeVolumeSchema>

export const serviceRuntimeVolumesSchema = z.object({
    serviceId: z.string(),
    volumes: z.array(serviceRuntimeVolumeSchema),
})
export type ServiceRuntimeVolumes = z.output<typeof serviceRuntimeVolumesSchema>

export const serviceRuntimeVolumeBackupSchema = z.object({
    id: z.string(),
    volumeName: z.string(),
    serviceId: z.string(),
    environment: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    createdAt: z.string(),
    status: z.enum(['creating', 'completed', 'failed']),
    /** Encryption-at-rest marker; `unencrypted` is a valid legacy state. */
    encryption: backupEncryptionStateSchema,
    /** The most recent manual restore drill, or null before the first one. */
    lastDrill: backupDrillResultSchema.nullable(),
    /** `remote` means the local archive is gone and the row came from S3. */
    source: z.enum(['local', 'remote']).default('local'),
    /** Which destination a remote-only row came from; null for local rows. */
    sourceDestination: z
        .enum(['primary', 'secondary'])
        .nullable()
        .default(null),
    /** The off-host copy; `not-configured` is a valid local-only state. */
    remote: backupRemoteStateSchema,
    /** The replica copy; `not-configured` is a valid single-destination state. */
    secondary: backupRemoteStateSchema,
})
export type ServiceRuntimeVolumeBackup = z.output<
    typeof serviceRuntimeVolumeBackupSchema
>

export const serviceRuntimeVolumeBackupsSchema = z.object({
    serviceId: z.string(),
    backups: z.array(serviceRuntimeVolumeBackupSchema),
    /** Configured/healthy state of the env-first S3-compatible destination. */
    destination: backupDestinationStatusSchema,
    /** Configured/healthy state of the optional replica destination. */
    secondaryDestination: backupDestinationStatusSchema,
    /** Counts of local-only, primary-only, secondary-only and dual copies. */
    copyCounts: backupCopyCountsSchema,
    /** Whether NEW archives are encrypted; existing rows keep their own state. */
    encryption: backupEncryptionStatusSchema,
    /** Completed backups automatic retention keeps per service volume. */
    retentionKeep: z.number().int().min(1),
    /** What the most recent automatic prune removed and deliberately kept. */
    lastPrune: serviceVolumePruneResultSchema.nullable(),
})
export type ServiceRuntimeVolumeBackups = z.output<
    typeof serviceRuntimeVolumeBackupsSchema
>

const serviceRuntimeVolumesOps = standard.zod(
    serviceRuntimeVolumesSchema,
    'serviceRuntimeVolumes'
)

export const serviceRuntimeVolumesContract = serviceRuntimeVolumesOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes`
        )
    )
    .output(serviceRuntimeVolumesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceRuntimeVolumeBackupsOps = standard.zod(
    serviceRuntimeVolumeBackupsSchema,
    'serviceRuntimeVolumeBackups'
)

export const serviceRuntimeVolumeBackupsContract =
    serviceRuntimeVolumeBackupsOps
        .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
        .input((b) =>
            b.params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups`
            )
        )
        .output(serviceRuntimeVolumeBackupsSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const serviceRuntimeCreateVolumeBackupBodySchema = z.object({
    /** One of the volumes `serviceRuntime.volumes` lists for this service. */
    volumeName: z.string().min(1).max(255),
})
export type ServiceRuntimeCreateVolumeBackupBody = z.input<
    typeof serviceRuntimeCreateVolumeBackupBodySchema
>

const serviceRuntimeCreateVolumeBackupOps = standard.zod(
    serviceRuntimeVolumeBackupSchema,
    'serviceRuntimeCreateVolumeBackup'
)

export const serviceRuntimeCreateVolumeBackupContract =
    serviceRuntimeCreateVolumeBackupOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups`
                )
                .body(serviceRuntimeCreateVolumeBackupBodySchema)
        )
        .output(serviceRuntimeVolumeBackupSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const serviceRuntimeVolumeBackupDownloadSchema = z.object({
    backupId: z.string(),
    filename: z.string(),
    contentType: z.literal('application/gzip'),
    /** Base64-encoded gzip archive; the runtime refuses files over its size cap. */
    content: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    /** Where the bytes were read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
})
export type ServiceRuntimeVolumeBackupDownload = z.output<
    typeof serviceRuntimeVolumeBackupDownloadSchema
>

const serviceRuntimeDownloadVolumeBackupOps = standard.zod(
    serviceRuntimeVolumeBackupDownloadSchema,
    'serviceRuntimeDownloadVolumeBackup'
)

export const serviceRuntimeDownloadVolumeBackupContract =
    serviceRuntimeDownloadVolumeBackupOps
        .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
        .input((b) =>
            b.params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups/${p('backupId', z.uuid())}/download`
            )
        )
        .output(serviceRuntimeVolumeBackupDownloadSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const serviceRuntimeRestoreVolumeBackupBodySchema = z.object({
    /** Restoring overwrites the volume; an explicit `true` is required. */
    confirm: z.boolean(),
})
export type ServiceRuntimeRestoreVolumeBackupBody = z.input<
    typeof serviceRuntimeRestoreVolumeBackupBodySchema
>

export const serviceRuntimeRestoreVolumeBackupResultSchema = z.object({
    backupId: z.string(),
    volumeName: z.string(),
    environment: z.string().nullable(),
    restoredAt: z.string(),
    /** Where the archive was read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
    message: z.string(),
})
export type ServiceRuntimeRestoreVolumeBackupResult = z.output<
    typeof serviceRuntimeRestoreVolumeBackupResultSchema
>

const serviceRuntimeRestoreVolumeBackupOps = standard.zod(
    serviceRuntimeRestoreVolumeBackupResultSchema,
    'serviceRuntimeRestoreVolumeBackup'
)

export const serviceRuntimeRestoreVolumeBackupContract =
    serviceRuntimeRestoreVolumeBackupOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups/${p('backupId', z.uuid())}/restore`
                )
                .body(serviceRuntimeRestoreVolumeBackupBodySchema)
        )
        .output(serviceRuntimeRestoreVolumeBackupResultSchema)
        .errors((e) => [
            // 404 unknown backup; 400 missing confirmation; 409 the runtime
            // could not verify the volume's running mount state.
            ...standardDomainErrorContracts(e),
        ])
        .build()

export const serviceRuntimeDeleteVolumeBackupResultSchema = z.object({
    success: z.boolean(),
    message: z.string(),
})

export const serviceRuntimeCopyVolumeBackupResultSchema = z.object({
    backup: serviceRuntimeVolumeBackupSchema,
    message: z.string(),
})

export const serviceRuntimeDrillVolumeBackupResultSchema = z.object({
    backup: serviceRuntimeVolumeBackupSchema,
    drill: backupDrillResultSchema,
    message: z.string(),
})
export type ServiceRuntimeDrillVolumeBackupResult = z.output<
    typeof serviceRuntimeDrillVolumeBackupResultSchema
>

const serviceRuntimeDeleteVolumeBackupOps = standard.zod(
    serviceRuntimeDeleteVolumeBackupResultSchema,
    'serviceRuntimeDeleteVolumeBackup'
)

const serviceRuntimeCopyVolumeBackupOps = standard.zod(
    serviceRuntimeCopyVolumeBackupResultSchema,
    'serviceRuntimeCopyVolumeBackup'
)

const serviceRuntimeDrillVolumeBackupOps = standard.zod(
    serviceRuntimeDrillVolumeBackupResultSchema,
    'serviceRuntimeDrillVolumeBackup'
)

export const serviceRuntimeCopyVolumeBackupContract =
    serviceRuntimeCopyVolumeBackupOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups/${p('backupId', z.uuid())}/copy`
                )
                .body(z.object({}))
        )
        .output(serviceRuntimeCopyVolumeBackupResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const serviceRuntimeDeleteVolumeBackupContract =
    serviceRuntimeDeleteVolumeBackupOps
        .delete({ idFieldName: 'backupId', idSchema: z.uuid() })
        .input((b) =>
            b.params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups/${p('backupId', z.uuid())}`
            )
        )
        .output(serviceRuntimeDeleteVolumeBackupResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** Non-destructive: restores into a generated scratch volume, verifies and removes it. */
export const serviceRuntimeDrillVolumeBackupContract =
    serviceRuntimeDrillVolumeBackupOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/services/${p('serviceId', serviceIdSchema)}/runtime/volumes/backups/${p('backupId', z.uuid())}/drill`
                )
                .body(z.object({}))
        )
        .output(serviceRuntimeDrillVolumeBackupResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const serviceRuntimeContract = oc.router({
    overview: serviceRuntimeOverviewContract,
    placement: serviceRuntimePlacementContract,
    save: serviceRuntimeSaveContract,
    sleepPreview: serviceRuntimeSleepContract,
    wakePreview: serviceRuntimeWakeContract,
    scale: serviceRuntimeScaleContract,
    restart: serviceRuntimeRestartContract,
    applyEnvironmentChanges: serviceRuntimeApplyEnvironmentChangesContract,
    checkImageUpdate: serviceRuntimeCheckImageUpdateContract,
    imageUpdate: serviceRuntimeImageUpdateContract,
    volumes: serviceRuntimeVolumesContract,
    backups: serviceRuntimeVolumeBackupsContract,
    createBackup: serviceRuntimeCreateVolumeBackupContract,
    downloadBackup: serviceRuntimeDownloadVolumeBackupContract,
    restoreBackup: serviceRuntimeRestoreVolumeBackupContract,
    deleteBackup: serviceRuntimeDeleteVolumeBackupContract,
    copyBackup: serviceRuntimeCopyVolumeBackupContract,
    drillBackup: serviceRuntimeDrillVolumeBackupContract,
})
