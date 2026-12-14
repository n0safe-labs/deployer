import { Context, Effect } from 'effect'

import {
    serviceRuntimeAutoSleepScheduleSchema,
    type ServiceRuntimeApplyEnvironmentChangesResult,
    type ServiceRuntimeAutoscaling,
    type ServiceRuntimeAutoSleepOverride,
    type ServiceRuntimeAutoSleepSchedule,
    type ServiceRuntimeCheckImageUpdateResult,
    type ServiceRuntimeImageAutoUpdate,
    type ServiceRuntimeImageUpdate,
    type ServiceRuntimeImageAutoUpdateStatus,
    type ServiceRuntimeOverview,
    type ServiceRuntimePlacement,
    type ServiceRuntimePlacementNode,
    type ServiceRuntimeResources,
    type ServiceRuntimeRestartResult,
    type ServiceRuntimeSaveBody,
    type ServiceRuntimeScaleResult,
    type ServiceRuntimeSecurityScan,
    type ServiceRuntimeStoredPlacement,
    type ServiceRuntimeStoredUpdateConfig,
    type ServiceRuntimeVolume,
    type ServiceRuntimeVolumeBackup,
    type ServiceRuntimeVolumeBackups,
    type ServiceRuntimeVolumeBackupDownload,
    type ServiceRuntimeDrillVolumeBackupResult,
    type ServiceRuntimeVolumes,
} from '@deployer/bff-contracts'
import {
    imageAutoUpdateActionSchema,
    normalizeImageAutoUpdatePolicy,
    prebuiltImageOf,
    securityScanSeveritySchema,
} from '@deployer/contracts-entities'
import { clusterContract } from '@deployer/fleet-contracts'
import {
    deploymentContract,
    deploymentPeerContract,
    serviceVolumeContract,
} from '@deployer/runtime-contracts'
import { deploymentImageUpdateRouter } from '@deployer/runtime-contracts/modules/deployment/image-auto-update'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import {
    ProjectsWriteService,
    type ProjectsWriteServiceShape,
} from '../../projects/services/projects-write.service'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import {
    ServiceRuntimeEnvironmentNotComparableError,
    ServiceRuntimeNoSuccessfulReleaseError,
    ServiceRuntimeProductionSleepRefusedError,
    ServiceRuntimeSleepTargetRequiredError,
} from '../service-runtime.errors'
import { ServiceRuntimeClientsPort } from '../service-runtime.clients.port'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** The API-visible subset; the sidecar's nonce/tag stay server-side. */
function encryptionStateOf(encryption: {
    readonly status: 'encrypted' | 'unencrypted'
    readonly algorithm: 'aes-256-gcm' | null
    readonly version: number | null
    readonly keyVersion: number | null
    readonly kdfVersion: number | null
}) {
    return {
        status: encryption.status,
        algorithm: encryption.algorithm,
        version: encryption.version,
        keyVersion: encryption.keyVersion,
        kdfVersion: encryption.kdfVersion,
    }
}

/** A stored sleep window, or null when it is absent or unreadable. */
function autoSleepSchedule(
    value: unknown
): ServiceRuntimeAutoSleepSchedule | null {
    const parsed = serviceRuntimeAutoSleepScheduleSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/** A stored auto-sleep policy, or null when the row carries no valid object. */
function autoSleepPolicy(value: unknown): {
    enabled: boolean
    idleSeconds: number | null
    schedule: ServiceRuntimeAutoSleepSchedule | null
    applyTo: 'previews' | 'all'
} | null {
    if (!isRecord(value)) return null
    return {
        enabled: typeof value.enabled === 'boolean' ? value.enabled : true,
        idleSeconds:
            typeof value.idleSeconds === 'number' &&
            Number.isInteger(value.idleSeconds) &&
            value.idleSeconds > 0
                ? value.idleSeconds
                : null,
        schedule: autoSleepSchedule(value.schedule),
        // Pre-existing rows stored no `applyTo`; the platform default is
        // preview-only, so that is what the screen must show.
        applyTo: value.applyTo === 'all' ? 'all' : 'previews',
    }
}

/** A stored per-environment policy; an absent `applyTo` means "inherit". */
function autoSleepOverride(
    value: unknown
): ServiceRuntimeAutoSleepOverride | null {
    const policy = autoSleepPolicy(value)
    if (policy === null) return null
    return {
        ...policy,
        applyTo:
            isRecord(value) &&
            (value.applyTo === 'all' || value.applyTo === 'previews')
                ? value.applyTo
                : null,
    }
}

const DEFAULT_AUTOSCALING: ServiceRuntimeAutoscaling = {
    enabled: false,
    minReplicas: 1,
    maxReplicas: 10,
    targetCpuPercent: null,
    targetMemoryPercent: null,
    cooldownSeconds: 300,
}

/** A stored percent target, or null when it is absent/unreadable. */
function percentOrNull(value: unknown): number | null {
    return typeof value === 'number' &&
        Number.isFinite(value) &&
        value > 0 &&
        value <= 100
        ? value
        : null
}

/**
 * The stored policy, normalized for the screen. A missing row is the disabled
 * default; impossible bounds fall back rather than letting the form show a
 * range the runtime would refuse to act on.
 */
function autoscalingPolicy(value: unknown): ServiceRuntimeAutoscaling {
    if (!isRecord(value)) return DEFAULT_AUTOSCALING
    const minReplicas =
        typeof value.minReplicas === 'number' &&
        Number.isInteger(value.minReplicas) &&
        value.minReplicas >= 0 &&
        value.minReplicas <= 100
            ? value.minReplicas
            : DEFAULT_AUTOSCALING.minReplicas
    const maxReplicas =
        typeof value.maxReplicas === 'number' &&
        Number.isInteger(value.maxReplicas) &&
        value.maxReplicas >= 1 &&
        value.maxReplicas <= 100
            ? value.maxReplicas
            : DEFAULT_AUTOSCALING.maxReplicas
    if (minReplicas > maxReplicas) return DEFAULT_AUTOSCALING
    return {
        enabled: value.enabled === true,
        minReplicas,
        maxReplicas,
        targetCpuPercent: percentOrNull(value.targetCpuPercent),
        targetMemoryPercent: percentOrNull(value.targetMemoryPercent),
        cooldownSeconds:
            typeof value.cooldownSeconds === 'number' &&
            Number.isInteger(value.cooldownSeconds) &&
            value.cooldownSeconds >= 0 &&
            value.cooldownSeconds <= 86_400
                ? value.cooldownSeconds
                : DEFAULT_AUTOSCALING.cooldownSeconds,
    }
}

/**
 * FEAT-067: the stored image-scan policy, normalized for the screen.
 *
 * An absent row is the disabled default. An explicit `enabled: true` survives a
 * malformed threshold (which falls back to `high`), so a hand-edited row can never
 * quietly turn the gate off; `failOnScannerError` defaults to the safe `true`.
 */
function securityScanPolicy(value: unknown): ServiceRuntimeSecurityScan {
    if (!isRecord(value)) {
        return {
            enabled: false,
            severityThreshold: 'high',
            failOnScannerError: true,
        }
    }
    const threshold = securityScanSeveritySchema.safeParse(
        value.severityThreshold
    )
    return {
        enabled: value.enabled === true,
        severityThreshold: threshold.success ? threshold.data : 'high',
        failOnScannerError:
            typeof value.failOnScannerError === 'boolean'
                ? value.failOnScannerError
                : true,
    }
}

function imageAutoUpdatePolicy(value: unknown): {
    enabled: boolean
    intervalSeconds: number
} {
    return normalizeImageAutoUpdatePolicy(value)
}

function imageAutoUpdateStatus(
    value: unknown
): ServiceRuntimeImageAutoUpdateStatus {
    if (!isRecord(value)) {
        return {
            lastCheckedAt: null,
            lastDigest: null,
            lastAction: null,
            reason: null,
        }
    }
    const action = imageAutoUpdateActionSchema.safeParse(value.lastAction)
    return {
        lastCheckedAt:
            typeof value.lastCheckedAt === 'string'
                ? value.lastCheckedAt
                : null,
        lastDigest:
            typeof value.lastDigest === 'string' ? value.lastDigest : null,
        lastAction: action.success ? action.data : null,
        reason: typeof value.reason === 'string' ? value.reason : null,
    }
}

function imageAutoUpdateOf(service: {
    readonly providerId?: string | null
    readonly providerConfig?: unknown
    readonly builderConfig?: unknown
    readonly metadata?: unknown
}): ServiceRuntimeImageAutoUpdate {
    const runner = isRecord(service.builderConfig) ? service.builderConfig : {}
    const providerConfig = isRecord(service.providerConfig)
        ? service.providerConfig
        : null
    const image = prebuiltImageOf({
        providerId: service.providerId ?? null,
        providerConfig,
    })
    const metadata = isRecord(service.metadata) ? service.metadata : null
    return {
        policy: imageAutoUpdatePolicy(runner.autoUpdate),
        status: imageAutoUpdateStatus(metadata?.autoUpdate),
        supported: image !== null,
        sourceImage: image,
    }
}

/** A number when the stored CPU quantity parses, else null (no limit / unreadable). */
function cpuValue(value: string | undefined): number | null {
    if (value === undefined || value.trim() === '') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

/**
 * `512m` / `1g` / a bare byte count → MiB, the unit the screen edits.
 *
 * Same parse the dashboard used before the read moved here, so a stored value the
 * screen already showed keeps reading the same way.
 */
function memoryMiB(value: string | undefined): number | null {
    if (value === undefined || value.trim() === '') return null
    const match = /^(\d+(?:\.\d+)?)\s*([kmgt])?$/i.exec(value.trim())
    if (match === null) return null
    const amount = Number(match[1])
    const unit = (match[2] ?? 'b').toLowerCase()
    const multiplier =
        unit === 'k'
            ? 1024
            : unit === 't'
              ? 1024 ** 4
              : unit === 'g'
                ? 1024 ** 3
                : unit === 'm'
                  ? 1024 ** 2
                  : 1
    return Math.max(1, Math.round((amount * multiplier) / 1024 ** 2))
}

/** MiB → the service row's `m` suffix. Null clears the limit/reservation. */
function memoryQuantity(value: number | null | undefined): string | undefined {
    return value === null || value === undefined
        ? undefined
        : `${String(value)}m`
}

function cpuQuantity(value: number | null | undefined): string | undefined {
    return value === null || value === undefined ? undefined : String(value)
}

function resourcesOf(
    limits: {
        readonly cpu?: string
        readonly memory?: string
        readonly reservations?: {
            readonly cpu?: string
            readonly memory?: string
        }
    } | null
): ServiceRuntimeResources {
    return {
        cpuLimit: cpuValue(limits?.cpu),
        memoryLimitMiB: memoryMiB(limits?.memory),
        cpuReservation: cpuValue(limits?.reservations?.cpu),
        memoryReservationMiB: memoryMiB(limits?.reservations?.memory),
    }
}

type FleetNode = {
    readonly nodeId: string
    readonly hostname: string
    readonly swarmRole: 'manager' | 'worker' | 'none'
    readonly availability: 'active' | 'pause' | 'drain'
    readonly state: 'active' | 'down'
    readonly labels: Record<string, string>
}

type PlacementTarget =
    | { readonly scope: 'label'; readonly key: string }
    | { readonly scope: 'id' }
    | { readonly scope: 'hostname' }
    | { readonly scope: 'role' }

interface PlacementConstraint {
    readonly target: PlacementTarget
    readonly operator: '==' | '!='
    readonly value: string
}

const PLACEMENT_CONSTRAINT =
    /^(node\.labels\.[^\s=!]+|node\.id|node\.hostname|node\.role)\s*(==|!=)\s*(.+)$/

/**
 * Parse the subset of swarm constraint syntax the fleet's node read can evaluate.
 * Anything else (`engine.labels.*`, `node.platform.*`) returns null: the screen
 * then reports eligibility as unknown instead of guessing.
 */
function parsePlacementConstraint(text: string): PlacementConstraint | null {
    const match = PLACEMENT_CONSTRAINT.exec(text.trim())
    if (match === null) return null
    const key = match[1] ?? ''
    const operator = match[2] === '!=' ? '!=' : '=='
    const value = (match[3] ?? '').trim()
    if (value === '') return null
    const target: PlacementTarget =
        key === 'node.id'
            ? { scope: 'id' }
            : key === 'node.hostname'
              ? { scope: 'hostname' }
              : key === 'node.role'
                ? { scope: 'role' }
                : { scope: 'label', key: key.slice('node.labels.'.length) }
    return { target, operator, value }
}

function matchesPlacementConstraint(
    constraint: PlacementConstraint,
    node: FleetNode
): boolean {
    const actual =
        constraint.target.scope === 'label'
            ? node.labels[constraint.target.key]
            : constraint.target.scope === 'id'
              ? node.nodeId
              : constraint.target.scope === 'hostname'
                ? node.hostname
                : node.swarmRole
    return constraint.operator === '=='
        ? actual === constraint.value
        : actual !== constraint.value
}

/**
 * The honest eligibility answer for one node: `null` as soon as one stored
 * constraint cannot be evaluated, otherwise "schedulable and every constraint
 * matches". No constraints means every schedulable node is eligible, which is
 * what "no filter" means.
 */
function placementEligible(
    node: FleetNode,
    constraints: readonly (PlacementConstraint | null)[]
): boolean | null {
    if (constraints.some((constraint) => constraint === null)) return null
    if (node.state !== 'active' || node.availability !== 'active') return false
    return constraints.every(
        (constraint) =>
            constraint === null || matchesPlacementConstraint(constraint, node)
    )
}

/**
 * The stored placement. A legacy/hand-edited row is normalized the same way the
 * runtime's `parsePlacement` does: only non-empty strings count, and an unknown
 * strategy is "no preference" rather than an invalid value shown in the form.
 */
function storedPlacement(
    runner: Record<string, unknown>
): ServiceRuntimeStoredPlacement {
    const raw = runner.placement
    if (!isRecord(raw)) return { constraints: [], strategy: null }
    return {
        constraints: Array.isArray(raw.constraints)
            ? raw.constraints.filter(
                  (entry): entry is string =>
                      typeof entry === 'string' && entry.trim() !== ''
              )
            : [],
        strategy:
            raw.strategy === 'spread' || raw.strategy === 'none'
                ? raw.strategy
                : null,
    }
}

function integerInRange(
    value: unknown,
    min: number,
    max: number
): number | null {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= min &&
        value <= max
        ? value
        : null
}

/**
 * The stored `updateConfig` normalized for the form. An out-of-range value reads
 * as "runner default" (null) instead of letting the screen submit a number the
 * write contract would refuse.
 */
function storedUpdateConfig(value: unknown): ServiceRuntimeStoredUpdateConfig {
    if (!isRecord(value)) {
        return {
            parallelism: null,
            delayMs: null,
            monitorMs: null,
            order: null,
            failureAction: null,
            maxFailureRatio: null,
        }
    }
    const ratio = value.maxFailureRatio
    return {
        parallelism: integerInRange(value.parallelism, 1, 100),
        delayMs: integerInRange(value.delayMs, 0, 3_600_000),
        monitorMs: integerInRange(value.monitorMs, 0, 3_600_000),
        order:
            value.order === 'stop-first' || value.order === 'start-first'
                ? value.order
                : null,
        failureAction:
            value.failureAction === 'pause' ||
            value.failureAction === 'continue' ||
            value.failureAction === 'rollback'
                ? value.failureAction
                : null,
        maxFailureRatio:
            typeof ratio === 'number' &&
            Number.isFinite(ratio) &&
            ratio >= 0 &&
            ratio <= 1
                ? ratio
                : null,
    }
}

/** The stop grace is the stored `gracefulShutdownSeconds`, bounded like the write. */
function stopGraceSecondsOf(value: unknown): number | null {
    return integerInRange(value, 0, 600)
}

function toPlacementNode(
    node: FleetNode,
    eligible: boolean | null
): ServiceRuntimePlacementNode {
    return {
        id: node.nodeId,
        name: node.hostname.trim() === '' ? node.nodeId : node.hostname,
        role: node.swarmRole,
        labels: node.labels,
        schedulable: node.state === 'active' && node.availability === 'active',
        eligible,
    }
}

type ServicePatch = Parameters<ProjectsWriteServiceShape['updateService']>[1]
type ServicePatchProcess = NonNullable<ServicePatch['processes']>[number]
type ServiceProcessBody = NonNullable<
    ServiceRuntimeSaveBody['processes']
>[number]

/**
 * The screen edits a whole process row, including the values the owner stores as absent
 * (`null` here). Map that back to the entity shape: an absent command/probe/limit is left
 * out instead of being written as `null`, which the owner's strict schema refuses.
 */
function toProcessPatch(process: ServiceProcessBody): ServicePatchProcess {
    const environmentVariables = process.environmentVariables ?? {}
    return {
        name: process.name,
        role: process.role,
        replicas: process.replicas ?? 1,
        ...(process.command === null ? {} : { command: process.command }),
        ...(Object.keys(environmentVariables).length === 0
            ? {}
            : { environmentVariables }),
        ...(process.healthCheck === null
            ? {}
            : {
                  healthCheck: {
                      command: process.healthCheck.command,
                      ...(process.healthCheck.intervalSeconds === null
                          ? {}
                          : {
                                intervalSeconds:
                                    process.healthCheck.intervalSeconds,
                            }),
                      ...(process.healthCheck.timeoutSeconds === null
                          ? {}
                          : {
                                timeoutSeconds:
                                    process.healthCheck.timeoutSeconds,
                            }),
                      ...(process.healthCheck.retries === null
                          ? {}
                          : { retries: process.healthCheck.retries }),
                      ...(process.healthCheck.startPeriodSeconds === null
                          ? {}
                          : {
                                startPeriodSeconds:
                                    process.healthCheck.startPeriodSeconds,
                            }),
                  },
              }),
        ...(process.resourceLimits === null
            ? {}
            : {
                  resourceLimits: {
                      ...(process.resourceLimits.cpu === null
                          ? {}
                          : { cpu: process.resourceLimits.cpu }),
                      ...(process.resourceLimits.memory === null
                          ? {}
                          : { memory: process.resourceLimits.memory }),
                  },
              }),
    }
}

/** The patch the owner merges: only the keys the operator changed. */
function toServicePatch(body: ServiceRuntimeSaveBody): ServicePatch {
    const patch: {
        replicas?: number
        port?: number | null
        resourceLimits?: Record<string, unknown> | null
        restartPolicy?: {
            condition?: 'none' | 'on-failure' | 'any'
            maxAttempts?: number
            delaySeconds?: number
        }
        processes?: ServicePatchProcess[]
        builderConfig?: Record<string, unknown>
    } = {}
    if (body.replicas !== undefined) patch.replicas = body.replicas
    if (body.port !== undefined) patch.port = body.port
    if (body.resources !== undefined) {
        const reservations = {
            cpu: cpuQuantity(body.resources.cpuReservation),
            memory: memoryQuantity(body.resources.memoryReservationMiB),
        }
        const hasReservations =
            reservations.cpu !== undefined || reservations.memory !== undefined
        patch.resourceLimits = {
            cpu: cpuQuantity(body.resources.cpuLimit),
            memory: memoryQuantity(body.resources.memoryLimitMiB),
            ...(hasReservations
                ? {
                      reservations: {
                          ...(reservations.cpu === undefined
                              ? {}
                              : { cpu: reservations.cpu }),
                          ...(reservations.memory === undefined
                              ? {}
                              : { memory: reservations.memory }),
                      },
                  }
                : {}),
        }
    }
    if (body.restartPolicy !== undefined) {
        patch.restartPolicy = {
            ...(body.restartPolicy.condition === null ||
            body.restartPolicy.condition === undefined
                ? {}
                : { condition: body.restartPolicy.condition }),
            ...(body.restartPolicy.maxAttempts === null ||
            body.restartPolicy.maxAttempts === undefined
                ? {}
                : { maxAttempts: body.restartPolicy.maxAttempts }),
            ...(body.restartPolicy.delaySeconds === null ||
            body.restartPolicy.delaySeconds === undefined
                ? {}
                : { delaySeconds: body.restartPolicy.delaySeconds }),
        }
    }
    if (body.processes !== undefined) {
        patch.processes = body.processes.map(toProcessPatch)
    }
    if (body.builderConfig !== undefined) {
        patch.builderConfig = {
            ...(body.builderConfig.startCommand === undefined
                ? {}
                : { startCommand: body.builderConfig.startCommand }),
            ...(body.builderConfig.gracefulShutdownSeconds === undefined
                ? {}
                : {
                      gracefulShutdownSeconds:
                          body.builderConfig.gracefulShutdownSeconds,
                  }),
            ...(body.builderConfig.strategy === undefined
                ? {}
                : { strategy: body.builderConfig.strategy }),
            ...(body.builderConfig.strategyOptions === undefined
                ? {}
                : { strategyOptions: body.builderConfig.strategyOptions }),
            ...(body.builderConfig.environmentStrategies === undefined
                ? {}
                : {
                      environmentStrategies:
                          body.builderConfig.environmentStrategies,
                  }),
            ...(body.builderConfig.autoSleep === undefined
                ? {}
                : {
                      autoSleep: {
                          enabled: body.builderConfig.autoSleep.enabled,
                          ...(body.builderConfig.autoSleep.applyTo === undefined
                              ? {}
                              : {
                                    applyTo:
                                        body.builderConfig.autoSleep.applyTo,
                                }),
                          ...(typeof body.builderConfig.autoSleep
                              .idleSeconds === 'number'
                              ? {
                                    idleSeconds:
                                        body.builderConfig.autoSleep
                                            .idleSeconds,
                                }
                              : {}),
                          // A null/absent schedule clears it: the owner
                          // replaces the whole `autoSleep` object.
                          ...(body.builderConfig.autoSleep.schedule ===
                              undefined ||
                          body.builderConfig.autoSleep.schedule === null
                              ? {}
                              : {
                                    schedule:
                                        body.builderConfig.autoSleep.schedule,
                                }),
                      },
                  }),
            ...(body.builderConfig.environmentAutoSleep === undefined
                ? {}
                : {
                      environmentAutoSleep: Object.fromEntries(
                          Object.entries(
                              body.builderConfig.environmentAutoSleep
                          ).map(([environment, policy]) => [
                              environment,
                              {
                                  enabled: policy.enabled,
                                  // `null` in the screen means "inherit the
                                  // service scope"; the stored override schema
                                  // has no null, so omit the key and let the
                                  // resolver inherit it.
                                  ...(policy.applyTo === 'previews' ||
                                  policy.applyTo === 'all'
                                      ? { applyTo: policy.applyTo }
                                      : {}),
                                  ...(typeof policy.idleSeconds === 'number'
                                      ? { idleSeconds: policy.idleSeconds }
                                      : {}),
                                  ...(policy.schedule === undefined ||
                                  policy.schedule === null
                                      ? {}
                                      : { schedule: policy.schedule }),
                              },
                          ])
                      ),
                  }),
            ...(body.builderConfig.autoscaling === undefined
                ? {}
                : {
                      autoscaling: {
                          enabled: body.builderConfig.autoscaling.enabled,
                          minReplicas:
                              body.builderConfig.autoscaling.minReplicas,
                          maxReplicas:
                              body.builderConfig.autoscaling.maxReplicas,
                          ...(body.builderConfig.autoscaling
                              .targetCpuPercent === null
                              ? {}
                              : {
                                    targetCpuPercent:
                                        body.builderConfig.autoscaling
                                            .targetCpuPercent,
                                }),
                          ...(body.builderConfig.autoscaling
                              .targetMemoryPercent === null
                              ? {}
                              : {
                                    targetMemoryPercent:
                                        body.builderConfig.autoscaling
                                            .targetMemoryPercent,
                                }),
                          cooldownSeconds:
                              body.builderConfig.autoscaling.cooldownSeconds,
                      },
                  }),
            ...(body.builderConfig.securityScan === undefined
                ? {}
                : {
                      securityScan: {
                          enabled: body.builderConfig.securityScan.enabled,
                          severityThreshold:
                              body.builderConfig.securityScan.severityThreshold,
                          failOnScannerError:
                              body.builderConfig.securityScan
                                  .failOnScannerError,
                      },
                  }),
            ...(body.builderConfig.imageAutoUpdate === undefined
                ? {}
                : {
                      imageAutoUpdate: {
                          enabled: body.builderConfig.imageAutoUpdate.enabled,
                          intervalSeconds:
                              body.builderConfig.imageAutoUpdate
                                  .intervalSeconds,
                      },
                  }),
        }
    }
    // FEAT-045: the scheduler keys live in `builderConfig` because that is what
    // `resolveDeploymentRequest` reads. They are written exactly as stored (no
    // reshaping), and only when the caller sent them: the owner merges this patch
    // over the stored object, so an untouched key keeps its value.
    if (body.placement !== undefined) {
        patch.builderConfig = {
            ...(patch.builderConfig ?? {}),
            placement: {
                constraints: body.placement.constraints,
                ...(body.placement.strategy === undefined
                    ? {}
                    : { strategy: body.placement.strategy }),
            },
        }
    }
    if (body.updateConfig !== undefined) {
        patch.builderConfig = {
            ...(patch.builderConfig ?? {}),
            updateConfig: {
                ...(body.updateConfig.parallelism === undefined
                    ? {}
                    : { parallelism: body.updateConfig.parallelism }),
                ...(body.updateConfig.delayMs === undefined
                    ? {}
                    : { delayMs: body.updateConfig.delayMs }),
                ...(body.updateConfig.monitorMs === undefined
                    ? {}
                    : { monitorMs: body.updateConfig.monitorMs }),
                ...(body.updateConfig.order === undefined
                    ? {}
                    : { order: body.updateConfig.order }),
                ...(body.updateConfig.failureAction === undefined
                    ? {}
                    : { failureAction: body.updateConfig.failureAction }),
                ...(body.updateConfig.maxFailureRatio === undefined
                    ? {}
                    : {
                          maxFailureRatio: body.updateConfig.maxFailureRatio,
                      }),
            },
        }
    }
    if (body.stopGraceSeconds !== undefined) {
        // The runner option is named `stopGraceSeconds`; the saved service
        // stores it as `builderConfig.gracefulShutdownSeconds`, the key the
        // deployment resolver reads into that option.
        patch.builderConfig = {
            ...(patch.builderConfig ?? {}),
            gracefulShutdownSeconds: body.stopGraceSeconds,
        }
    }
    return patch
}

/**
 * The service Runtime tab: desired runtime config read from the service row, live
 * placement read from the fleet, the writes the contracts serve (save, scale and
 * restart), and the named-volume backup procedures.
 *
 * ── WHY VOLUMES COME FROM THE RUNTIME ───────────────────────────────────────
 * The runtime owns the naming rules that attribute a Docker volume to a service
 * (`deployer-storage-<serviceId12>-<environment>` and the explicit
 * `deployer.service_id` label). The fleet's engine volume list is node-wide and
 * cannot answer "which volumes belong to this service", so these methods forward
 * the runtime's attribution instead of listing the node.
 */
class ServiceRuntimeServiceImpl {
    overview(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const runner: Record<string, unknown> = isRecord(
                service.builderConfig
            )
                ? service.builderConfig
                : {}
            const retention = service.deploymentRetention
            const restart = service.restartPolicy
            const strategyOptions = isRecord(runner.strategyOptions)
                ? runner.strategyOptions
                : {}
            const strategyMode =
                runner.strategy === 'recreate' ||
                runner.strategy === 'blue-green' ||
                runner.strategy === 'canary'
                    ? runner.strategy
                    : 'rolling'
            const perEnvironment: Record<string, unknown> = isRecord(
                runner.environmentStrategies
            )
                ? runner.environmentStrategies
                : {}
            const autoSleep = autoSleepPolicy(runner.autoSleep) ?? {
                enabled: true,
                idleSeconds: null,
                schedule: null,
                applyTo: 'previews' as const,
            }
            const environmentAutoSleep = isRecord(runner.environmentAutoSleep)
                ? Object.fromEntries(
                      Object.entries(runner.environmentAutoSleep).flatMap(
                          ([environment, value]) => {
                              const policy = autoSleepOverride(value)
                              return policy === null
                                  ? []
                                  : [[environment, policy]]
                          }
                      )
                  )
                : {}
            const scheduling = {
                placement: storedPlacement(runner),
                updateConfig: storedUpdateConfig(runner.updateConfig),
                stopGraceSeconds: stopGraceSecondsOf(
                    runner.gracefulShutdownSeconds
                ),
            }

            return {
                service: {
                    id: service.id,
                    name: service.name,
                    type: service.type,
                    port: service.port,
                },
                replicas: service.replicas ?? 0,
                resources: resourcesOf(service.resourceLimits ?? null),
                restartPolicy: {
                    condition: restart?.condition ?? null,
                    maxAttempts: restart?.maxAttempts ?? null,
                    delaySeconds: restart?.delaySeconds ?? null,
                },
                autoSleep: {
                    policy: autoSleep,
                    perEnvironment: environmentAutoSleep,
                },
                autoscaling: autoscalingPolicy(runner.autoscaling),
                securityScan: securityScanPolicy(runner.securityScan),
                imageAutoUpdate: imageAutoUpdateOf({
                    providerId: service.providerId,
                    providerConfig: service.providerConfig,
                    builderConfig: service.builderConfig,
                    metadata: service.metadata,
                }),
                deploymentStrategy: {
                    mode: strategyMode,
                    options: {
                        progressDeadlineSeconds:
                            typeof strategyOptions.progressDeadlineSeconds ===
                            'number'
                                ? strategyOptions.progressDeadlineSeconds
                                : null,
                        drainSeconds:
                            typeof strategyOptions.drainSeconds === 'number'
                                ? strategyOptions.drainSeconds
                                : null,
                        canaryPauseSeconds:
                            typeof strategyOptions.canaryPauseSeconds ===
                            'number'
                                ? strategyOptions.canaryPauseSeconds
                                : null,
                        canaryWeight:
                            typeof strategyOptions.canaryWeight === 'number'
                                ? strategyOptions.canaryWeight
                                : null,
                        maxUnavailable:
                            typeof strategyOptions.maxUnavailable === 'number'
                                ? strategyOptions.maxUnavailable
                                : null,
                        maxSurge:
                            typeof strategyOptions.maxSurge === 'number'
                                ? strategyOptions.maxSurge
                                : null,
                    },
                    perEnvironment: Object.fromEntries(
                        Object.entries(perEnvironment).filter(
                            (
                                entry
                            ): entry is [
                                string,
                                (
                                    | 'rolling'
                                    | 'recreate'
                                    | 'blue-green'
                                    | 'canary'
                                ),
                            ] =>
                                entry[1] === 'rolling' ||
                                entry[1] === 'recreate' ||
                                entry[1] === 'blue-green' ||
                                entry[1] === 'canary'
                        )
                    ),
                },
                scheduling,
                process: {
                    startCommand:
                        typeof runner.startCommand === 'string' &&
                        runner.startCommand.trim() !== ''
                            ? runner.startCommand
                            : null,
                    gracefulShutdownSeconds:
                        typeof runner.gracefulShutdownSeconds === 'number'
                            ? runner.gracefulShutdownSeconds
                            : null,
                },
                healthCheck: {
                    path: service.healthCheckPath,
                    intervalSeconds: service.healthCheckInterval,
                    timeoutSeconds: service.healthCheckTimeout,
                    retries: service.healthCheckRetries,
                    method: service.healthCheckMethod ?? null,
                    scheme: service.healthCheckScheme ?? null,
                    host: service.healthCheckHost ?? null,
                    port: service.healthCheckPort ?? null,
                    startPeriodSeconds: service.healthCheckStartPeriod ?? null,
                    expectedStatus: service.healthCheckExpectedStatus ?? null,
                    expectedText: service.healthCheckExpectedText ?? null,
                    command: service.healthCheckCommand ?? null,
                },
                retention:
                    retention == null
                        ? null
                        : {
                              maxSuccessfulDeployments:
                                  retention.maxSuccessfulDeployments ?? null,
                              maxImages: retention.maxImages ?? null,
                              keepArtifacts: retention.keepArtifacts ?? null,
                              autoCleanup: retention.autoCleanup ?? null,
                              cleanupSchedule:
                                  retention.cleanupSchedule ?? null,
                          },
                processes: (service.processes ?? []).map((process) => ({
                    name: process.name,
                    role: process.role,
                    command: process.command ?? null,
                    replicas: process.replicas,
                    environmentVariables: process.environmentVariables ?? {},
                    healthCheck:
                        process.healthCheck === undefined
                            ? null
                            : {
                                  command: process.healthCheck.command,
                                  intervalSeconds:
                                      process.healthCheck.intervalSeconds ??
                                      null,
                                  timeoutSeconds:
                                      process.healthCheck.timeoutSeconds ??
                                      null,
                                  retries: process.healthCheck.retries ?? null,
                                  startPeriodSeconds:
                                      process.healthCheck.startPeriodSeconds ??
                                      null,
                              },
                    resourceLimits:
                        process.resourceLimits === undefined
                            ? null
                            : {
                                  cpu: process.resourceLimits.cpu ?? null,
                                  memory: process.resourceLimits.memory ?? null,
                              },
                })),
                portMappings: (service.portMappings ?? []).map((mapping) => ({
                    name: mapping.name ?? null,
                    containerPort: mapping.containerPort,
                    hostPort: mapping.hostPort ?? null,
                    protocol: mapping.protocol,
                })),
                notChecked: [],
                denied: [],
                generatedAt: new Date().toISOString(),
            } satisfies ServiceRuntimeOverview
        })
    }

    placement(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'nodes'>()
            const nodes = yield* attempt(
                outcomes,
                'nodes',
                Effect.gen({ self: this }, function* () {
                    const clients = yield* ServiceRuntimeClientsPort
                    const cluster = clients.effectFor('fleet', clusterContract)
                    return yield* cluster.listNodes({ includeDown: true })
                })
            )

            const runner = isRecord(service.builderConfig)
                ? service.builderConfig
                : {}
            const placement = storedPlacement(runner)
            const constraints = placement.constraints.map(
                parsePlacementConstraint
            )

            return {
                serviceId,
                nodes: (nodes ?? []).map((node) =>
                    toPlacementNode(node, placementEligible(node, constraints))
                ),
                constraints: placement.constraints,
                strategy: placement.strategy,
                // The save contract stores these in builderConfig.placement.
                constraintsServed: true,
                notChecked: outcomes.notChecked,
                denied: outcomes.denied,
                generatedAt: new Date().toISOString(),
            } satisfies ServiceRuntimePlacement
        })
    }

    save(serviceId: string, body: ServiceRuntimeSaveBody) {
        return Effect.gen({ self: this }, function* () {
            const writes = yield* ProjectsWriteService
            return yield* writes.updateService(serviceId, toServicePatch(body))
        })
    }

    /**
     * The latest successful deployment for a service, optionally restricted to
     * one environment. Sleep/wake act on a DEPLOYMENT, not a service row: a
     * preview is one release whose image is replayed later.
     */
    private latestSuccessfulDeployment(
        serviceId: string,
        environment?: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const listed = yield* deployments.list({
                query: {
                    limit: 20,
                    offset: 0,
                    sortBy: 'createdAt',
                    sortDirection: 'desc',
                    filter: {
                        serviceId: {
                            operator: 'eq' as const,
                            value: serviceId,
                        },
                        status: {
                            operator: 'eq' as const,
                            value: 'success' as const,
                        },
                    },
                },
            })
            return (
                listed.data.find(
                    (deployment) =>
                        environment === undefined ||
                        deployment.environment === environment
                ) ?? null
            )
        })
    }

    sleepPreview(
        serviceId: string,
        environment: string,
        confirmProduction = false
    ) {
        return Effect.gen({ self: this }, function* () {
            const target = environment.trim()
            if (target === '') {
                return yield* new ServiceRuntimeSleepTargetRequiredError({
                    serviceId,
                })
            }
            if (target.toLowerCase() === 'production' && !confirmProduction) {
                return yield* new ServiceRuntimeProductionSleepRefusedError({
                    serviceId,
                    environment: target,
                })
            }
            const latest = yield* this.latestSuccessfulDeployment(
                serviceId,
                target
            )
            if (latest === null) {
                return yield* new ServiceRuntimeNoSuccessfulReleaseError({
                    serviceId,
                })
            }
            const clients = yield* ServiceRuntimeClientsPort
            const previews = clients.effectFor(
                'runtime',
                deploymentPeerContract
            )
            yield* previews.previewSleep({ params: { id: latest.id } })
            return { ok: true as const, message: null }
        })
    }

    wakePreview(serviceId: string, environment?: string) {
        return Effect.gen({ self: this }, function* () {
            const latest = yield* this.latestSuccessfulDeployment(
                serviceId,
                environment
            )
            if (latest === null) {
                return yield* new ServiceRuntimeNoSuccessfulReleaseError({
                    serviceId,
                })
            }
            const clients = yield* ServiceRuntimeClientsPort
            const previews = clients.effectFor(
                'runtime',
                deploymentPeerContract
            )
            return yield* previews.previewWake({ params: { id: latest.id } })
        })
    }

    scale(serviceId: string, replicas: number) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const result = yield* deployments.scale({
                params: { serviceId },
                body: { replicas },
            })
            return result satisfies ServiceRuntimeScaleResult
        })
    }

    /**
     * The named Docker volumes the runtime attributes to this service. An empty
     * list is the honest answer for a service that mounts none; the fleet's
     * node-wide volume list is never substituted for it.
     */
    volumes(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const result = yield* volumes.listVolumes({
                params: { serviceId },
            })
            return {
                serviceId: result.serviceId,
                volumes: result.volumes.map((volume): ServiceRuntimeVolume => ({
                    name: volume.name,
                    driver: volume.driver,
                    createdAt: volume.createdAt,
                    sizeBytes: volume.sizeBytes,
                    environment: volume.environment,
                    ownership: volume.ownership,
                    inUse: volume.inUse,
                })),
            } satisfies ServiceRuntimeVolumes
        })
    }

    /** Backups recorded for this service, newest first. */
    backups(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const result = yield* volumes.listBackups({
                params: { serviceId },
            })
            return {
                serviceId: result.serviceId,
                backups: result.backups.map(
                    (backup): ServiceRuntimeVolumeBackup => ({
                        id: backup.id,
                        volumeName: backup.volumeName,
                        serviceId: backup.serviceId,
                        environment: backup.environment,
                        sizeBytes: backup.sizeBytes,
                        createdAt: backup.createdAt,
                        status: backup.status,
                        encryption: encryptionStateOf(backup.encryption),
                        lastDrill: backup.lastDrill,
                        source: backup.source,
                        sourceDestination: backup.sourceDestination,
                        remote: backup.remote,
                        secondary: backup.secondary,
                    })
                ),
                destination: result.destination,
                secondaryDestination: result.secondaryDestination,
                copyCounts: result.copyCounts,
                encryption: result.encryption,
                retentionKeep: result.retentionKeep,
                lastPrune: result.lastPrune,
            } satisfies ServiceRuntimeVolumeBackups
        })
    }

    createBackup(serviceId: string, body: { volumeName: string }) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const created = yield* volumes.createBackup({
                params: { serviceId },
                body: { volumeName: body.volumeName },
            })
            return created satisfies ServiceRuntimeVolumeBackup
        })
    }

    downloadBackup(serviceId: string, backupId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const file = yield* volumes.downloadBackup({
                params: { serviceId, backupId },
            })
            return file satisfies ServiceRuntimeVolumeBackupDownload
        })
    }

    restoreBackup(serviceId: string, backupId: string, confirm: boolean) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            return yield* volumes.restoreBackup({
                params: { serviceId, backupId },
                body: { confirm },
            })
        })
    }

    copyBackup(serviceId: string, backupId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const result = (yield* volumes.copyBackup({
                params: { serviceId, backupId },
            })) as {
                readonly backup: ServiceRuntimeVolumeBackup
                readonly message: string
            }
            return {
                backup: {
                    id: result.backup.id,
                    volumeName: result.backup.volumeName,
                    serviceId: result.backup.serviceId,
                    environment: result.backup.environment,
                    sizeBytes: result.backup.sizeBytes,
                    createdAt: result.backup.createdAt,
                    status: result.backup.status,
                    encryption: encryptionStateOf(result.backup.encryption),
                    lastDrill: result.backup.lastDrill,
                    source: result.backup.source,
                    sourceDestination: result.backup.sourceDestination,
                    remote: result.backup.remote,
                    secondary: result.backup.secondary,
                } satisfies ServiceRuntimeVolumeBackup,
                message: result.message,
            }
        })
    }

    drillBackup(serviceId: string, backupId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            const result = yield* volumes.drillBackup({
                params: { serviceId, backupId },
            })
            return {
                backup: {
                    id: result.backup.id,
                    volumeName: result.backup.volumeName,
                    serviceId: result.backup.serviceId,
                    environment: result.backup.environment,
                    sizeBytes: result.backup.sizeBytes,
                    createdAt: result.backup.createdAt,
                    status: result.backup.status,
                    encryption: encryptionStateOf(result.backup.encryption),
                    lastDrill: result.backup.lastDrill,
                    source: result.backup.source,
                    sourceDestination: result.backup.sourceDestination,
                    remote: result.backup.remote,
                    secondary: result.backup.secondary,
                } satisfies ServiceRuntimeVolumeBackup,
                drill: result.drill,
                message: result.message,
            } satisfies ServiceRuntimeDrillVolumeBackupResult
        })
    }

    deleteBackup(serviceId: string, backupId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const volumes = clients.effectFor('runtime', serviceVolumeContract)
            return yield* volumes.deleteBackup({
                params: { serviceId, backupId },
            })
        })
    }

    /**
     * Deploy the service's last successful release again, without rebuilding.
     *
     * The runtime has no service-level restart, and `retry` refuses anything that is
     * not failed or cancelled. `rollback` is the same-artifact path: it validates the
     * target's sealed manifest and recorded image and replays them. Naming the same
     * successful deployment as both ends therefore redeploys that release instead
     * of rebuilding the source. The runtime keeps the access check and every
     * refusal (a pruned image, a blocked environment); this method adds no bypass.
     */
    restart(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)

            const latest = yield* deployments.list({
                query: {
                    limit: 1,
                    offset: 0,
                    sortBy: 'createdAt',
                    sortDirection: 'desc',
                    filter: {
                        serviceId: {
                            operator: 'eq' as const,
                            value: serviceId,
                        },
                        status: {
                            operator: 'eq' as const,
                            value: 'success' as const,
                        },
                    },
                },
            })
            const source = latest.data[0]
            if (source === undefined) {
                return yield* new ServiceRuntimeNoSuccessfulReleaseError({
                    serviceId,
                })
            }

            const restarted = yield* deployments.rollback({
                params: { id: source.id },
                body: {
                    targetDeploymentId: source.id,
                    reason: 'Restart requested from the service Runtime tab',
                },
            })

            // The rollback acknowledgement carries the id but not the status. The
            // runtime creates the row as `queued` (a rollback has no approval gate),
            // so a null read means the row is already gone; the id is still real and
            // the release page will say what happened.
            const started = yield* deployments.findById({
                params: { id: restarted.rollbackDeploymentId },
            })

            return {
                releaseId: restarted.rollbackDeploymentId,
                status: started?.status ?? 'queued',
                message: `Redeployed the last successful release (${source.id}); no build ran.`,
            } satisfies ServiceRuntimeRestartResult
        })
    }

    /**
     * Apply the environment variables saved for one environment NOW.
     *
     * `redeployStatus` is the runtime read that resolves the environment and names
     * the successful deployment in force for it; rolling that deployment back to
     * itself is the same sealed-artifact replay `restart` uses, so no build runs
     * and the saved env values are resolved fresh from the store. The environment
     * must be comparable (`needed !== null`) and have a successful release;
     * anything else is a conflict here. The replay runs exactly the checks the
     * rollback path owns (service access, the rollback state machine, the sealed
     * manifest/image and project deployment capacity); it does not add approval or
     * freeze gates, and this method does not claim them.
     */
    applyEnvironmentChanges(serviceId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)

            const status = yield* deployments.redeployStatus({
                // The read builder carries its generic `id` beside the route's
                // `serviceId`; the runtime ignores it.
                params: { id: serviceId, serviceId },
                query: { environment: environmentId },
            })
            if (status.needed === null) {
                return yield* new ServiceRuntimeEnvironmentNotComparableError({
                    serviceId,
                    reason: status.reason,
                })
            }
            if (status.deployedDeploymentId === null) {
                return yield* new ServiceRuntimeNoSuccessfulReleaseError({
                    serviceId,
                })
            }

            const restarted = yield* deployments.rollback({
                params: { id: status.deployedDeploymentId },
                body: {
                    targetDeploymentId: status.deployedDeploymentId,
                    reason: 'environment variables changed',
                },
            })

            // Same as restart: the acknowledgement carries the id but not the
            // status, so a null read means the row is already gone while the id
            // itself is real and the release page will say what happened.
            const started = yield* deployments.findById({
                params: { id: restarted.rollbackDeploymentId },
            })

            return {
                releaseId: restarted.rollbackDeploymentId,
                status: started?.status ?? 'queued',
                environment: status.environment,
                affectedKeys: status.changes.filter(
                    (change) => change.kind === 'environment'
                ).length,
                message: `Redeployed the release in force for '${status.environment}'; no build ran.`,
            } satisfies ServiceRuntimeApplyEnvironmentChangesResult
        })
    }

    /**
     * FEAT-069: ask the runtime to resolve the configured image tag now. The
     * runtime performs the write-access check, the registry read and the normal
     * deployment trigger; the screen only renders the returned status.
     */
    checkImageUpdate(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor('runtime', deploymentContract)
            const result = yield* deployments.checkImageAutoUpdate({
                params: { serviceId },
            })
            return result satisfies ServiceRuntimeCheckImageUpdateResult
        })
    }

    /**
     * E10: the read-only image comparison. Forwarded unchanged: the runtime
     * resolves the registry digest and compares it with the deployment in
     * force, queueing nothing and writing no status. A typed runtime failure
     * (404/403) propagates as-is.
     */
    imageUpdate(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceRuntimeClientsPort
            const deployments = clients.effectFor(
                'runtime',
                deploymentImageUpdateRouter
            )
            const result = yield* deployments.compareImageUpdate({
                params: { serviceId },
            })
            return result satisfies ServiceRuntimeImageUpdate
        })
    }
}

export type ServiceRuntimeServiceShape = ServiceRuntimeServiceImpl

export class ServiceRuntimeService extends Context.Service<
    ServiceRuntimeService,
    ServiceRuntimeServiceShape
>()('bff/ServiceRuntimeService') {
    static readonly live = ServiceRuntimeServiceImpl
}
