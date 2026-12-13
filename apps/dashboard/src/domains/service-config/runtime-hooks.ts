'use client'

/**
 * Data hooks for a service's Runtime tab.
 *
 * Real: the service row (replicas, limits and reservations, restart policy, start command,
 * shutdown grace, the health check, retention, declared processes and port mappings), the
 * fleet's live nodes, the save, scale through the runtime, and the restart — which queues a
 * new release from the service's last successful one instead of rebuilding it.
 *
 * The update strategy is served through the same overview/save procedures
 * (`deploymentStrategy` + `builderConfig.strategy*`). FEAT-045's advanced
 * scheduling (placement constraints and spread, swarm update config, stop grace)
 * is read from `overview.scheduling` and saved as first-class body fields that the
 * BFF writes back into `builderConfig`, where the runtime already reads them.
 * Persistent volumes and their backups come from the runtime's per-service volume
 * procedures (never the fleet's node-wide volume list).
 */

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import {
    serviceRuntimeAutoSleepScheduleSchema,
    type ServiceRuntimeAutoSleepSchedule,
    type ServiceRuntimeOverview,
    type ServiceRuntimePlacement,
    type ServiceRuntimeSaveBody,
    type ServiceRuntimeVolumeBackupDownload,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { serviceConfigEndpoints } from './endpoints'
import { serviceConfigInvalidations } from './invalidations'
import { toYaml, validateLimits, type YamlValue } from './model'

const runtimeKey = (serviceId: string) =>
    [['service-runtime', serviceId]] as const

export function useRuntimeOverview(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...serviceConfigEndpoints.runtimeOverview.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

/**
 * The fleet's node inventory plus this service's stored placement. It changes
 * only when a save changes the placement or the fleet changes its nodes, so the
 * save's invalidation is the refresh path; no timer polls it.
 */
export function useRuntimePlacement(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.runtimePlacement.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

export function useSaveRuntime(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save runtime settings',
        success:
            'Runtime settings saved. Deployment settings apply on the next rollout; autoscaling applies on its next pass.',
        mutationFn: (body: ServiceRuntimeSaveBody) =>
            serviceConfigEndpoints.runtimeSave.call({
                params: { serviceId },
                body,
            }),
        onSuccess: enhanced.runtimeSave.withInvalidationOnSuccess(() => {
            void queryClient.invalidateQueries({
                queryKey: runtimeKey(serviceId),
            })
        }),
    })
}

// ── persistent volumes ──────────────────────────────────────────────────────

export function useRuntimeVolumes(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.runtimeVolumes.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

export function useRuntimeVolumeBackups(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.runtimeBackups.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

export function useCreateVolumeBackup(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Back up volume',
        success: (backup) => `Backup of ${backup.volumeName} created`,
        mutationFn: (volumeName: string) =>
            serviceConfigEndpoints.runtimeCreateBackup.call({
                params: { serviceId },
                body: { volumeName },
            }),
        onSuccess: enhanced.runtimeCreateBackup.withInvalidationOnSuccess(
            () => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
            }
        ),
    })
}

export function useCopyVolumeBackup(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Copy volume backup to destination',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            serviceConfigEndpoints.runtimeCopyBackup.call({
                params: { serviceId, backupId },
            }),
        onSuccess: enhanced.runtimeCopyBackup.withInvalidationOnSuccess(() => {
            void queryClient.invalidateQueries({
                queryKey: runtimeKey(serviceId),
            })
        }),
    })
}

export function useRestoreVolumeBackup(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Restore volume backup',
        success: (result) => result.message,
        mutationFn: (input: { backupId: string; confirm: boolean }) =>
            serviceConfigEndpoints.runtimeRestoreBackup.call({
                params: { serviceId, backupId: input.backupId },
                body: { confirm: input.confirm },
            }),
        onSuccess: enhanced.runtimeRestoreBackup.withInvalidationOnSuccess(
            () => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
            }
        ),
    })
}

export function useDeleteVolumeBackup(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete volume backup',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            serviceConfigEndpoints.runtimeDeleteBackup.call({
                params: { serviceId, backupId },
            }),
        onSuccess: enhanced.runtimeDeleteBackup.withInvalidationOnSuccess(
            () => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
            }
        ),
    })
}

/**
 * A restore drill is non-destructive: the runtime extracts into a generated
 * scratch volume and removes it. No confirmation flag is required.
 */
export function useDrillVolumeBackup(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Run volume restore drill',
        success: (result) => result.message,
        mutationFn: (backupId: string) =>
            serviceConfigEndpoints.runtimeDrillBackup.call({
                params: { serviceId, backupId },
            }),
        onSuccess: enhanced.runtimeDrillBackup.withInvalidationOnSuccess(() => {
            void queryClient.invalidateQueries({
                queryKey: runtimeKey(serviceId),
            })
        }),
    })
}

/**
 * Download the archive as a file. The runtime returns base64 inside its JSON
 * procedure (there is no object store yet), so the browser turns it back into
 * the gzip bytes before saving it.
 */
export function useDownloadVolumeBackup(serviceId: string) {
    return useMutationToast({
        label: 'Download volume backup',
        success: (file) => `Downloaded ${file.filename}`,
        mutationFn: async (backupId: string) => {
            const file =
                await serviceConfigEndpoints.runtimeDownloadBackup.call({
                    params: { serviceId, backupId },
                })
            saveBackupFile(file)
            return file
        },
    })
}

function saveBackupFile(file: ServiceRuntimeVolumeBackupDownload) {
    const binary = atob(file.content)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    const url = URL.createObjectURL(
        new Blob([bytes], { type: file.contentType })
    )
    const link = document.createElement('a')
    link.href = url
    link.download = file.filename
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1000)
}

export function useScaleRuntime(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Scale service',
        success: (data) =>
            `Now running ${String(data.runningReplicas)} of ${String(data.replicas)} ${data.replicas === 1 ? 'task' : 'tasks'}`,
        mutationFn: (replicas: number) =>
            serviceConfigEndpoints.runtimeScale.call({
                params: { serviceId },
                body: { replicas },
            }),
        onSuccess: enhanced.runtimeScale.withInvalidationOnSuccess(() => {
            void queryClient.invalidateQueries({
                queryKey: runtimeKey(serviceId),
            })
        }),
    })
}

/**
 * Queue a new release from the service's last successful one. The server replays the recorded
 * artifact, so this restarts the release that already worked instead of rebuilding the source.
 */
export function useRestartService(
    serviceId: string,
    options: { onStarted?: (releaseId: string) => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Restart service',
        success: (data) => data.message,
        mutationFn: () =>
            serviceConfigEndpoints.runtimeRestart.call({
                params: { serviceId },
            }),
        onSuccess: enhanced.runtimeRestart.withInvalidationOnSuccess((data) => {
            void queryClient.invalidateQueries({
                queryKey: runtimeKey(serviceId),
            })
            options.onStarted?.((data as { releaseId: string }).releaseId)
        }),
    })
}

/**
 * Resolve the configured image tag NOW and record the outcome. A changed tag queues a normal
 * deployment through the runtime; an unchanged or unsupported one records that status.
 */
export function useCheckImageUpdate(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Check image update',
        success: (data) => data.message,
        mutationFn: () =>
            serviceConfigEndpoints.runtimeCheckImageUpdate.call({
                params: { serviceId },
            }),
        onSuccess: enhanced.runtimeCheckImageUpdate.withInvalidationOnSuccess(
            () => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
            }
        ),
    })
}

/**
 * The environment fields the sleep picker needs. Structural on purpose: the
 * helper is unit-tested without the query layer and only reads the name and the
 * kind the environment contract serves.
 */
export interface RuntimeEnvironmentChoice {
    name: string
    kind?: string
}

/** Production must be chosen explicitly; it is never the default target. */
export function isProductionEnvironment(
    environment: RuntimeEnvironmentChoice
): boolean {
    return (
        environment.kind === 'production' ||
        environment.name.trim().toLowerCase() === 'production'
    )
}

function matchesEnvironment(
    environment: RuntimeEnvironmentChoice,
    value: string
): boolean {
    return (
        environment.kind === value ||
        environment.name.trim().toLowerCase() === value
    )
}

/**
 * The environment to preselect in the sleep picker.
 *
 * A production environment is never returned by default: sleeping stops a
 * deployment, so production is only ever reached after the operator picks it and
 * types its name. Prefer a preview, then staging, then development, then any
 * other non-production environment.
 */
export function preferredSleepEnvironment(
    environments: readonly RuntimeEnvironmentChoice[]
): RuntimeEnvironmentChoice | null {
    const eligible = environments.filter(
        (environment) => !isProductionEnvironment(environment)
    )
    const preview = eligible.find(
        (environment) =>
            environment.kind === 'preview' ||
            matchesEnvironment(environment, 'preview')
    )
    if (preview !== undefined) return preview
    const staging = eligible.find((environment) =>
        matchesEnvironment(environment, 'staging')
    )
    if (staging !== undefined) return staging
    const development = eligible.find((environment) =>
        matchesEnvironment(environment, 'development')
    )
    if (development !== undefined) return development
    return eligible[0] ?? null
}

export interface SleepConfirmation {
    tone: 'danger' | 'default'
    title: string
    consequence: string
    /** Type-to-confirm text; production must be named explicitly. */
    confirmPhrase?: string
}

/**
 * The confirmation a sleep action must show. Production is the dangerous case:
 * it stops the newest successful production deployment, so the dialog names it
 * and makes the operator type the environment name.
 */
export function sleepConfirmation(
    environment: RuntimeEnvironmentChoice | null | undefined
): SleepConfirmation | null {
    if (environment === null || environment === undefined) return null
    const name = environment.name.trim()
    if (name === '') return null
    if (isProductionEnvironment(environment)) {
        return {
            tone: 'danger',
            title: `Sleep ${name}?`,
            consequence: `This stops the newest successful production deployment in ${name} and removes its running containers. Traffic to ${name} goes down until the next visit wakes it.`,
            confirmPhrase: name,
        }
    }
    return {
        tone: 'default',
        title: `Sleep ${name}?`,
        consequence: `This stops the newest successful deployment in ${name} and removes its running containers. The image and sealed release are kept; the next visit wakes it.`,
    }
}

/** Raised before any request when a caller tries to sleep with no target. */
export class SleepTargetRequiredError extends Error {
    constructor() {
        super(
            'Choose the environment to sleep. Sleep never falls back to another environment.'
        )
        this.name = 'SleepTargetRequiredError'
    }
}

/** The sleep body, or a typed refusal when the target is blank. */
export function sleepPreviewBody(
    environment: string,
    confirmProduction = false
): { environment: string; confirmProduction?: boolean } {
    const target = environment.trim()
    if (target === '') throw new SleepTargetRequiredError()
    return {
        environment: target,
        ...(confirmProduction ? { confirmProduction: true } : {}),
    }
}

/**
 * Scale one environment's newest successful release to zero (preview
 * lifecycle). The image and manifest are kept; waking replays them without a
 * build. The environment is required: the BFF otherwise picks the newest
 * successful deployment of ANY environment, which can stop production.
 */
export function useSleepPreview(serviceId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Sleep preview',
        success: (_data, variables) =>
            `The newest successful deployment in ${variables.environment.trim()} was scaled to zero. The next visit wakes it.`,
        mutationFn: (input: {
            environment: string
            confirmProduction?: boolean
        }) =>
            serviceConfigEndpoints.runtimeSleepPreview.call({
                params: { serviceId },
                body: sleepPreviewBody(
                    input.environment,
                    input.confirmProduction ?? false
                ),
            }),
        onSuccess: enhanced.runtimeSleepPreview.withInvalidationOnSuccess(
            () => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
            }
        ),
    })
}

export function useWakePreview(
    serviceId: string,
    options: { onStarted?: (releaseId: string) => void } = {}
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        serviceConfigEndpoints,
        serviceConfigInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Wake preview',
        success: (data) => data.message,
        mutationFn: () =>
            serviceConfigEndpoints.runtimeWakePreview.call({
                params: { serviceId },
                body: {},
            }),
        onSuccess: enhanced.runtimeWakePreview.withInvalidationOnSuccess(
            (data) => {
                void queryClient.invalidateQueries({
                    queryKey: runtimeKey(serviceId),
                })
                options.onStarted?.(
                    (data as { deploymentId: string }).deploymentId
                )
            }
        ),
    })
}

export type { ServiceRuntimeOverview, ServiceRuntimePlacement }

// ── draft ────────────────────────────────────────────────────────────────────

/**
 * One editable declared process. The API stores the environment as a record and the probe
 * as nullable numbers; the draft holds a `KEY=value` block and the same numbers, with empty
 * controls represented by `null` or `''`.
 */
export interface RuntimeProcessDraft {
    id: string
    name: string
    role: 'web' | 'worker'
    command: string
    replicas: number
    /** One `KEY=value` entry per line. */
    environmentVariables: string
    healthCheckCommand: string
    healthCheckIntervalSeconds: number | null
    healthCheckTimeoutSeconds: number | null
    healthCheckRetries: number | null
    healthCheckStartPeriodSeconds: number | null
    /** The owner's string quantity, such as `0.5`. */
    cpuLimit: string
    /** The owner's string quantity, such as `512m`. */
    memoryLimit: string
}

/** The editable form of a scheduled sleep window. */
export interface RuntimeAutoSleepScheduleDraft {
    /** IANA zone, such as `UTC` or `Europe/Paris`. */
    timezone: string
    /** Local start, inclusive (`HH:MM`, 24-hour). */
    start: string
    /** Local end, exclusive (`HH:MM`, 24-hour). */
    end: string
    /** ISO-8601 weekdays: 1 = Monday … 7 = Sunday. */
    days: number[]
}

/** A per-environment override; `enabled: null` inherits the service policy. */
export interface RuntimeAutoSleepDraft {
    enabled: boolean | null
    /** 0 means the service default, or the platform default when none is set. */
    idleSeconds: number
    /** Null inherits the service schedule; otherwise it replaces it. */
    schedule: RuntimeAutoSleepScheduleDraft | null
    /** Null inherits the service scope; otherwise it replaces it. */
    applyTo: 'previews' | 'all' | null
}

export interface RuntimeDraft {
    replicas: number
    cpuLimit: number | null
    cpuReservation: number | null
    memoryLimitMiB: number | null
    memoryReservationMiB: number | null
    /** Null means the runner's own default. */
    restartCondition: 'none' | 'on-failure' | 'any' | null
    maxAttempts: number
    startCommand: string
    gracefulShutdownSeconds: number
    /** FEAT-045: one scheduler constraint per line; empty means no filter. */
    placementConstraints: string
    /** `spread` balances across nodes; `none` keeps the default packing; `''` leaves it unset. */
    placementStrategy: 'spread' | 'none' | ''
    /** All null means the runner's update default. */
    updateParallelism: number | null
    updateDelayMs: number | null
    updateMonitorMs: number | null
    /** `''` keeps the runner default. */
    updateOrder: 'stop-first' | 'start-first' | ''
    /** `''` keeps the runner default. */
    updateFailureAction: 'pause' | 'continue' | 'rollback' | ''
    /** Fraction 0-1 of failed tasks before the failure action fires. */
    updateMaxFailureRatio: number | null
    /** Rollout sequence the next release uses. */
    strategy: 'rolling' | 'recreate' | 'blue-green' | 'canary'
    progressDeadlineSeconds: number
    drainSeconds: number
    canaryPauseSeconds: number
    /** New-version share while both versions are live; 100 is an instant cutover. */
    canaryWeight: number
    maxUnavailable: number
    maxSurge: number
    /** Environment name → mode, or '' to inherit the service default. */
    environmentStrategies: Record<string, string>
    /** Whether idle previews sleep; false keeps the workload warm. */
    autoSleepEnabled: boolean
    /** 0 means the platform default idle timeout. */
    autoSleepIdleSeconds: number
    /** `previews` keeps stable environments warm; `all` sleeps them too. */
    autoSleepApplyTo: 'previews' | 'all'
    /** Whether the service saves a scheduled sleep window. */
    autoSleepScheduleEnabled: boolean
    autoSleepScheduleTimezone: string
    autoSleepScheduleStart: string
    autoSleepScheduleEnd: string
    /** ISO-8601 weekdays: 1 = Monday … 7 = Sunday. */
    autoSleepScheduleDays: number[]
    /** Environment name → override, or `enabled: null` to inherit. */
    environmentAutoSleep: Record<string, RuntimeAutoSleepDraft>
    /** Horizontal autoscaling, enforced only on an active swarm. */
    autoscalingEnabled: boolean
    autoscalingMinReplicas: number
    autoscalingMaxReplicas: number
    /** 0 means "do not use the CPU signal". */
    autoscalingTargetCpuPercent: number
    /** 0 means "do not use the memory signal". */
    autoscalingTargetMemoryPercent: number
    autoscalingCooldownSeconds: number
    /** FEAT-067: scan the built image before the rollout. */
    securityScanEnabled: boolean
    securityScanThreshold: ServiceRuntimeOverview['securityScan']['severityThreshold']
    /** Block the release when a vulnerability scanner cannot complete. */
    securityScanFailOnScannerError: boolean
    /** FEAT-069: check a prebuilt image's tag digest and redeploy when it moves. */
    imageAutoUpdateEnabled: boolean
    /** Seconds between registry checks; the runtime refuses less than 300. */
    imageAutoUpdateIntervalSeconds: number
    /** Empty keeps the image's single implicit process. */
    processes: RuntimeProcessDraft[]
}

export interface RuntimeDraftErrors {
    replicas?: string
    cpu?: string
    memory?: string
    maxRetries?: string
    gracefulShutdown?: string
    placement?: string
    update?: string
    progressDeadline?: string
    drain?: string
    canaryPause?: string
    canaryWeight?: string
    surge?: string
    autoSleep?: string
    autoSleepSchedule?: string
    autoscaling?: string
    imageAutoUpdate?: string
    processes?: string
}

const PROCESS_NAME = /^[a-z][a-z0-9_-]*$/

/** The contract's placement bounds, mirrored so the form refuses them first. */
const PLACEMENT_MAX_CONSTRAINTS = 20
const PLACEMENT_MAX_CONSTRAINT_LENGTH = 300
const UPDATE_MAX_DELAY_MS = 3_600_000

/**
 * One scheduler constraint per non-blank line. Lines are trimmed; an empty
 * editor sends no filter. The caller's contract bounds are checked here so the
 * operator sees the problem next to the field, not after a round-trip.
 */
export function parsePlacementConstraintText(text: string): {
    constraints: string[]
    error: string | null
} {
    const constraints = text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
    if (constraints.length > PLACEMENT_MAX_CONSTRAINTS) {
        return {
            constraints,
            error: `Use at most ${String(PLACEMENT_MAX_CONSTRAINTS)} constraints.`,
        }
    }
    const tooLong = constraints.findIndex(
        (constraint) => constraint.length > PLACEMENT_MAX_CONSTRAINT_LENGTH
    )
    if (tooLong >= 0) {
        return {
            constraints,
            error: `Constraint ${String(tooLong + 1)} is longer than ${String(PLACEMENT_MAX_CONSTRAINT_LENGTH)} characters.`,
        }
    }
    return { constraints, error: null }
}

/**
 * The contract owns the schedule rules (IANA zone, `HH:MM`, ISO weekdays), so
 * the screen parses the draft with the same schema the server uses instead of
 * duplicating them.
 */
function validateAutoSleepSchedule(
    schedule: RuntimeAutoSleepScheduleDraft,
    label: string
): string | undefined {
    const parsed = serviceRuntimeAutoSleepScheduleSchema.safeParse(schedule)
    if (parsed.success) return undefined
    const issue = parsed.error.issues[0]
    return `${label}: ${issue?.message ?? 'enter a valid sleep window'}`
}

/** The draft's window as the contract shape, with a stable day order. */
function autoSleepScheduleBody(
    schedule: RuntimeAutoSleepScheduleDraft
): ServiceRuntimeAutoSleepSchedule {
    return {
        timezone: schedule.timezone.trim(),
        start: schedule.start.trim(),
        end: schedule.end.trim(),
        days: [...schedule.days].sort((left, right) => left - right),
    }
}

function environmentText(variables: Record<string, string>): string {
    return Object.entries(variables)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
}

/** `KEY=value` lines → the record the owner stores. An invalid line names its number. */
function parseEnvironmentText(text: string): {
    values: Record<string, string>
    error: string | null
} {
    const values: Record<string, string> = {}
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
        if (line.trim() === '') continue
        const separator = line.indexOf('=')
        if (separator <= 0) {
            return {
                values,
                error: `line ${String(index + 1)} is not KEY=value`,
            }
        }
        const key = line.slice(0, separator).trim()
        if (key === '' || /\s/.test(key)) {
            return {
                values,
                error: `line ${String(index + 1)} needs a name without spaces before "="`,
            }
        }
        values[key] = line.slice(separator + 1)
    }
    return { values, error: null }
}

/**
 * The owner's own invariants for a declared list: unique names, exactly one `web` role, and
 * a valid name. The screen checks them before it sends a PATCH so an edit fails next to the
 * row instead of only after the round-trip.
 */
export function validateRuntimeProcesses(
    processes: readonly RuntimeProcessDraft[]
): string | undefined {
    const issues: string[] = []
    const names = new Set<string>()
    for (const process of processes) {
        const name = process.name.trim()
        if (name === '') {
            issues.push('Every process needs a name.')
        } else {
            if (!PROCESS_NAME.test(name)) {
                issues.push(
                    `"${name}" must start with a lowercase letter and use only lowercase letters, digits, "-" and "_".`
                )
            }
            if (names.has(name)) {
                issues.push(`The process name "${name}" is used twice.`)
            }
        }
        names.add(name)
        if (process.replicas < 1) {
            issues.push(
                `"${name === '' ? 'A process' : name}" needs at least 1 replica.`
            )
        }
        const environment = parseEnvironmentText(process.environmentVariables)
        if (environment.error !== null) {
            issues.push(
                `"${name === '' ? 'A process' : name}": ${environment.error}.`
            )
        }
        const probe = process.healthCheckCommand.trim()
        if (probe !== '') {
            if (
                process.healthCheckIntervalSeconds !== null &&
                process.healthCheckIntervalSeconds < 1
            ) {
                issues.push(
                    `"${name === '' ? 'A process' : name}" needs an interval of at least 1 second.`
                )
            }
            if (
                process.healthCheckTimeoutSeconds !== null &&
                process.healthCheckTimeoutSeconds < 1
            ) {
                issues.push(
                    `"${name === '' ? 'A process' : name}" needs a timeout of at least 1 second.`
                )
            }
        }
    }
    const webProcesses = processes.filter(
        (process) => process.role === 'web'
    ).length
    if (processes.length > 0 && webProcesses !== 1) {
        issues.push(
            `Exactly one process must have the web role; found ${String(webProcesses)}.`
        )
    }
    return issues.length === 0 ? undefined : issues.join(' ')
}

/**
 * Every environment the editor must render, in a stable order: the server's
 * environment list first, then any stored override key it did not return. The
 * union matters because a save replaces each whole map in `builderConfig`; a
 * key that is not in the draft would be erased by a shallow merge.
 */
function draftEnvironmentNames(
    environmentNames: readonly string[],
    ...stored: readonly Record<string, unknown>[]
): string[] {
    const names: string[] = []
    const seen = new Set<string>()
    for (const name of [
        ...environmentNames,
        ...stored.flatMap((map) => Object.keys(map)),
    ]) {
        if (name.trim() === '' || seen.has(name)) continue
        seen.add(name)
        names.push(name)
    }
    return names
}

/** The stored config, with the two unset values filled by the runner's documented defaults. */
export function draftFromOverview(
    overview: ServiceRuntimeOverview,
    environmentNames: readonly string[] = []
): RuntimeDraft {
    const environments = draftEnvironmentNames(
        environmentNames,
        overview.deploymentStrategy.perEnvironment,
        overview.autoSleep.perEnvironment
    )
    return {
        replicas: overview.replicas,
        cpuLimit: overview.resources.cpuLimit,
        cpuReservation: overview.resources.cpuReservation,
        memoryLimitMiB: overview.resources.memoryLimitMiB,
        memoryReservationMiB: overview.resources.memoryReservationMiB,
        restartCondition: overview.restartPolicy.condition,
        maxAttempts: overview.restartPolicy.maxAttempts ?? 0,
        startCommand: overview.process.startCommand ?? '',
        gracefulShutdownSeconds:
            overview.scheduling.stopGraceSeconds ??
            overview.process.gracefulShutdownSeconds ??
            30,
        placementConstraints:
            overview.scheduling.placement.constraints.join('\n'),
        placementStrategy: overview.scheduling.placement.strategy ?? '',
        updateParallelism: overview.scheduling.updateConfig.parallelism,
        updateDelayMs: overview.scheduling.updateConfig.delayMs,
        updateMonitorMs: overview.scheduling.updateConfig.monitorMs,
        updateOrder: overview.scheduling.updateConfig.order ?? '',
        updateFailureAction:
            overview.scheduling.updateConfig.failureAction ?? '',
        updateMaxFailureRatio: overview.scheduling.updateConfig.maxFailureRatio,
        strategy: overview.deploymentStrategy.mode,
        progressDeadlineSeconds:
            overview.deploymentStrategy.options.progressDeadlineSeconds ?? 900,
        drainSeconds: overview.deploymentStrategy.options.drainSeconds ?? 10,
        canaryPauseSeconds:
            overview.deploymentStrategy.options.canaryPauseSeconds ?? 15,
        canaryWeight:
            overview.deploymentStrategy.options.canaryWeight ??
            (overview.deploymentStrategy.mode === 'canary' ? 10 : 100),
        maxUnavailable: overview.deploymentStrategy.options.maxUnavailable ?? 0,
        maxSurge: overview.deploymentStrategy.options.maxSurge ?? 1,
        environmentStrategies: Object.fromEntries(
            environments.map((environment) => [
                environment,
                overview.deploymentStrategy.perEnvironment[environment] ?? '',
            ])
        ),
        autoSleepEnabled: overview.autoSleep.policy.enabled,
        autoSleepIdleSeconds: overview.autoSleep.policy.idleSeconds ?? 0,
        autoSleepApplyTo: overview.autoSleep.policy.applyTo,
        autoSleepScheduleEnabled: overview.autoSleep.policy.schedule !== null,
        autoSleepScheduleTimezone:
            overview.autoSleep.policy.schedule?.timezone ?? 'UTC',
        autoSleepScheduleStart:
            overview.autoSleep.policy.schedule?.start ?? '22:00',
        autoSleepScheduleEnd:
            overview.autoSleep.policy.schedule?.end ?? '07:00',
        autoSleepScheduleDays: overview.autoSleep.policy.schedule?.days ?? [
            1, 2, 3, 4, 5, 6, 7,
        ],
        environmentAutoSleep: Object.fromEntries(
            environments.map((environment) => {
                const policy = overview.autoSleep.perEnvironment[environment]
                return [
                    environment,
                    {
                        enabled: policy?.enabled ?? null,
                        idleSeconds: policy?.idleSeconds ?? 0,
                        applyTo: policy?.applyTo ?? null,
                        schedule:
                            policy?.schedule === undefined ||
                            policy.schedule === null
                                ? null
                                : {
                                      timezone: policy.schedule.timezone,
                                      start: policy.schedule.start,
                                      end: policy.schedule.end,
                                      days: policy.schedule.days ?? [
                                          1, 2, 3, 4, 5, 6, 7,
                                      ],
                                  },
                    },
                ]
            })
        ),
        autoscalingEnabled: overview.autoscaling.enabled,
        autoscalingMinReplicas: overview.autoscaling.minReplicas,
        autoscalingMaxReplicas: overview.autoscaling.maxReplicas,
        autoscalingTargetCpuPercent: overview.autoscaling.targetCpuPercent ?? 0,
        autoscalingTargetMemoryPercent:
            overview.autoscaling.targetMemoryPercent ?? 0,
        autoscalingCooldownSeconds: overview.autoscaling.cooldownSeconds,
        securityScanEnabled: overview.securityScan.enabled,
        securityScanThreshold: overview.securityScan.severityThreshold,
        securityScanFailOnScannerError:
            overview.securityScan.failOnScannerError,
        imageAutoUpdateEnabled: overview.imageAutoUpdate.policy.enabled,
        imageAutoUpdateIntervalSeconds:
            overview.imageAutoUpdate.policy.intervalSeconds,
        processes: overview.processes.map((process, index) => ({
            id: `process-${String(index)}-${process.name}`,
            name: process.name,
            role: process.role,
            command: process.command ?? '',
            replicas: process.replicas,
            environmentVariables: environmentText(process.environmentVariables),
            healthCheckCommand: process.healthCheck?.command ?? '',
            healthCheckIntervalSeconds:
                process.healthCheck?.intervalSeconds ?? null,
            healthCheckTimeoutSeconds:
                process.healthCheck?.timeoutSeconds ?? null,
            healthCheckRetries: process.healthCheck?.retries ?? null,
            healthCheckStartPeriodSeconds:
                process.healthCheck?.startPeriodSeconds ?? null,
            cpuLimit: process.resourceLimits?.cpu ?? '',
            memoryLimit: process.resourceLimits?.memory ?? '',
        })),
    }
}

export function validateRuntimeDraft(draft: RuntimeDraft): RuntimeDraftErrors {
    const errors: RuntimeDraftErrors = {}
    const limits = validateLimits(draft)
    if (limits.cpu) errors.cpu = limits.cpu
    if (limits.memory) errors.memory = limits.memory
    if (draft.replicas < 0) errors.replicas = 'Enter 0 or more replicas'
    if (draft.restartCondition === 'on-failure' && draft.maxAttempts < 1) {
        errors.maxRetries = 'Enter at least 1 retry, or choose Always'
    }
    if (
        draft.gracefulShutdownSeconds < 0 ||
        draft.gracefulShutdownSeconds > 600
    ) {
        errors.gracefulShutdown = 'Enter a stop grace between 0 and 600 seconds'
    }
    const placement = parsePlacementConstraintText(draft.placementConstraints)
    if (placement.error !== null) errors.placement = placement.error
    if (
        draft.updateParallelism !== null &&
        (draft.updateParallelism < 1 || draft.updateParallelism > 100)
    ) {
        errors.update = 'Enter parallelism between 1 and 100 tasks'
    } else if (
        (draft.updateDelayMs !== null &&
            (draft.updateDelayMs < 0 ||
                draft.updateDelayMs > UPDATE_MAX_DELAY_MS)) ||
        (draft.updateMonitorMs !== null &&
            (draft.updateMonitorMs < 0 ||
                draft.updateMonitorMs > UPDATE_MAX_DELAY_MS))
    ) {
        errors.update =
            'Enter a delay and monitor window between 0 and 3600000 ms'
    } else if (
        draft.updateMaxFailureRatio !== null &&
        (draft.updateMaxFailureRatio < 0 || draft.updateMaxFailureRatio > 1)
    ) {
        errors.update = 'Enter a failure ratio between 0 and 1'
    }
    if (draft.progressDeadlineSeconds < 1) {
        errors.progressDeadline = 'Enter at least 1 second'
    }
    if (draft.drainSeconds < 0) errors.drain = 'Enter 0 or more seconds'
    if (draft.canaryPauseSeconds < 0) {
        errors.canaryPause = 'Enter 0 or more seconds'
    }
    if (draft.canaryWeight < 1 || draft.canaryWeight > 100) {
        errors.canaryWeight = 'Enter a new-version weight between 1 and 100'
    }
    if (draft.maxUnavailable < 0 || draft.maxSurge < 0) {
        errors.surge = 'Enter 0 or more'
    }
    if (
        draft.autoSleepIdleSeconds < 0 ||
        draft.autoSleepIdleSeconds > 604_800
    ) {
        errors.autoSleep =
            'Enter an idle timeout between 0 and 604800 seconds (0 uses the platform default)'
    }
    if (draft.autoSleepScheduleEnabled) {
        const scheduleError = validateAutoSleepSchedule(
            {
                timezone: draft.autoSleepScheduleTimezone,
                start: draft.autoSleepScheduleStart,
                end: draft.autoSleepScheduleEnd,
                days: draft.autoSleepScheduleDays,
            },
            'Sleep schedule'
        )
        if (scheduleError !== undefined) {
            errors.autoSleepSchedule = scheduleError
        }
    }
    for (const [environment, policy] of Object.entries(
        draft.environmentAutoSleep
    )) {
        if (policy.idleSeconds < 0 || policy.idleSeconds > 604_800) {
            errors.autoSleep = `${environment} needs an idle timeout between 0 and 604800 seconds`
            break
        }
        if (policy.enabled === null && policy.idleSeconds > 0) {
            errors.autoSleep = `${environment} needs a sleep choice before it can set an idle timeout`
            break
        }
        if (policy.schedule !== null) {
            const scheduleError = validateAutoSleepSchedule(
                policy.schedule,
                `${environment} sleep schedule`
            )
            if (scheduleError !== undefined) {
                errors.autoSleepSchedule = scheduleError
                break
            }
        }
    }
    if (draft.autoscalingMinReplicas < 0 || draft.autoscalingMaxReplicas < 1) {
        errors.autoscaling =
            'Enter bounds of 0 or more, with a maximum of at least 1'
    } else if (draft.autoscalingMinReplicas > draft.autoscalingMaxReplicas) {
        errors.autoscaling = 'The minimum replicas must not exceed the maximum'
    } else if (
        draft.autoscalingTargetCpuPercent < 0 ||
        draft.autoscalingTargetCpuPercent > 100 ||
        draft.autoscalingTargetMemoryPercent < 0 ||
        draft.autoscalingTargetMemoryPercent > 100
    ) {
        errors.autoscaling =
            'Enter a target between 1 and 100, or 0 to disable it'
    } else if (
        draft.autoscalingEnabled &&
        draft.autoscalingTargetCpuPercent === 0 &&
        draft.autoscalingTargetMemoryPercent === 0
    ) {
        errors.autoscaling =
            'Set a CPU or memory target before enabling autoscaling'
    } else if (
        draft.autoscalingCooldownSeconds < 0 ||
        draft.autoscalingCooldownSeconds > 86_400
    ) {
        errors.autoscaling = 'Enter a cooldown between 0 and 86400 seconds'
    }
    if (
        draft.imageAutoUpdateIntervalSeconds < 300 ||
        draft.imageAutoUpdateIntervalSeconds > 86_400
    ) {
        errors.imageAutoUpdate =
            'Enter an interval between 300 and 86400 seconds (at least 5 minutes)'
    }
    const processes = validateRuntimeProcesses(draft.processes)
    if (processes !== undefined) errors.processes = processes
    return errors
}

export function countRuntimeDraftErrors(errors: RuntimeDraftErrors): number {
    return Object.values(errors).filter(Boolean).length
}

/** The PATCH the screen sends: every editable value, so clearing one is a real write. */
export function draftToSaveBody(draft: RuntimeDraft): ServiceRuntimeSaveBody {
    return {
        replicas: draft.replicas,
        resources: {
            cpuLimit: draft.cpuLimit,
            memoryLimitMiB: draft.memoryLimitMiB,
            cpuReservation: draft.cpuReservation,
            memoryReservationMiB: draft.memoryReservationMiB,
        },
        restartPolicy: {
            condition: draft.restartCondition,
            maxAttempts: draft.maxAttempts,
        },
        processes: draft.processes.map((process) => {
            const environmentVariables = parseEnvironmentText(
                process.environmentVariables
            ).values
            const command = process.healthCheckCommand.trim()
            const cpu = process.cpuLimit.trim()
            const memory = process.memoryLimit.trim()
            return {
                name: process.name.trim(),
                role: process.role,
                command: process.command.trim() === '' ? null : process.command,
                replicas: process.replicas,
                environmentVariables,
                healthCheck:
                    command === ''
                        ? null
                        : {
                              command,
                              intervalSeconds:
                                  process.healthCheckIntervalSeconds,
                              timeoutSeconds: process.healthCheckTimeoutSeconds,
                              retries: process.healthCheckRetries,
                              startPeriodSeconds:
                                  process.healthCheckStartPeriodSeconds,
                          },
                resourceLimits:
                    cpu === '' && memory === ''
                        ? null
                        : {
                              cpu: cpu === '' ? null : cpu,
                              memory: memory === '' ? null : memory,
                          },
            }
        }),
        // FEAT-045: the BFF writes these into `builderConfig`, where the runtime
        // already reads `placement`, `updateConfig` and the stop grace.
        placement: {
            constraints: parsePlacementConstraintText(
                draft.placementConstraints
            ).constraints,
            ...(draft.placementStrategy === ''
                ? {}
                : { strategy: draft.placementStrategy }),
        },
        updateConfig: {
            ...(draft.updateParallelism === null
                ? {}
                : { parallelism: draft.updateParallelism }),
            ...(draft.updateDelayMs === null
                ? {}
                : { delayMs: draft.updateDelayMs }),
            ...(draft.updateMonitorMs === null
                ? {}
                : { monitorMs: draft.updateMonitorMs }),
            ...(draft.updateOrder === '' ? {} : { order: draft.updateOrder }),
            ...(draft.updateFailureAction === ''
                ? {}
                : { failureAction: draft.updateFailureAction }),
            ...(draft.updateMaxFailureRatio === null
                ? {}
                : { maxFailureRatio: draft.updateMaxFailureRatio }),
        },
        stopGraceSeconds: draft.gracefulShutdownSeconds,
        builderConfig: {
            startCommand: draft.startCommand,
            gracefulShutdownSeconds: draft.gracefulShutdownSeconds,
            strategy: draft.strategy,
            strategyOptions: {
                progressDeadlineSeconds: draft.progressDeadlineSeconds,
                drainSeconds: draft.drainSeconds,
                canaryPauseSeconds: draft.canaryPauseSeconds,
                ...(draft.canaryWeight < 100
                    ? { canaryWeight: draft.canaryWeight }
                    : {}),
                maxUnavailable: draft.maxUnavailable,
                maxSurge: draft.maxSurge,
            },
            environmentStrategies: Object.fromEntries(
                Object.entries(draft.environmentStrategies).filter(
                    (
                        entry
                    ): entry is [
                        string,
                        'rolling' | 'recreate' | 'blue-green' | 'canary',
                    ] =>
                        entry[1] === 'rolling' ||
                        entry[1] === 'recreate' ||
                        entry[1] === 'blue-green' ||
                        entry[1] === 'canary'
                )
            ),
            autoSleep: {
                enabled: draft.autoSleepEnabled,
                applyTo: draft.autoSleepApplyTo,
                ...(draft.autoSleepIdleSeconds > 0
                    ? { idleSeconds: draft.autoSleepIdleSeconds }
                    : {}),
                ...(draft.autoSleepScheduleEnabled
                    ? {
                          schedule: autoSleepScheduleBody({
                              timezone: draft.autoSleepScheduleTimezone,
                              start: draft.autoSleepScheduleStart,
                              end: draft.autoSleepScheduleEnd,
                              days: draft.autoSleepScheduleDays,
                          }),
                      }
                    : {}),
            },
            environmentAutoSleep: Object.fromEntries(
                Object.entries(draft.environmentAutoSleep)
                    .filter(
                        (
                            entry
                        ): entry is [
                            string,
                            RuntimeAutoSleepDraft & { enabled: boolean },
                        ] => entry[1].enabled !== null
                    )
                    .map(([environment, policy]) => [
                        environment,
                        {
                            enabled: policy.enabled,
                            ...(policy.applyTo === null
                                ? {}
                                : { applyTo: policy.applyTo }),
                            idleSeconds:
                                policy.idleSeconds > 0
                                    ? policy.idleSeconds
                                    : null,
                            ...(policy.schedule === null
                                ? {}
                                : {
                                      schedule: autoSleepScheduleBody(
                                          policy.schedule
                                      ),
                                  }),
                        },
                    ])
            ),
            autoscaling: {
                enabled: draft.autoscalingEnabled,
                minReplicas: draft.autoscalingMinReplicas,
                maxReplicas: draft.autoscalingMaxReplicas,
                targetCpuPercent:
                    draft.autoscalingTargetCpuPercent > 0
                        ? draft.autoscalingTargetCpuPercent
                        : null,
                targetMemoryPercent:
                    draft.autoscalingTargetMemoryPercent > 0
                        ? draft.autoscalingTargetMemoryPercent
                        : null,
                cooldownSeconds: draft.autoscalingCooldownSeconds,
            },
            securityScan: {
                enabled: draft.securityScanEnabled,
                severityThreshold: draft.securityScanThreshold,
                failOnScannerError: draft.securityScanFailOnScannerError,
            },
            imageAutoUpdate: {
                enabled: draft.imageAutoUpdateEnabled,
                intervalSeconds: draft.imageAutoUpdateIntervalSeconds,
            },
        },
    }
}

/**
 * The exact `builderConfig` the BFF stores for this draft: the form's
 * `builderConfig` plus the scheduler fields the save body carries at the top
 * level (the BFF maps them into `builderConfig` before the PATCH).
 */
export function draftToBuilderConfigPayload(
    draft: RuntimeDraft
): Record<string, unknown> {
    const body = draftToSaveBody(draft)
    return {
        ...(body.builderConfig ?? {}),
        ...(body.placement === undefined ? {} : { placement: body.placement }),
        ...(body.updateConfig === undefined
            ? {}
            : { updateConfig: body.updateConfig }),
        ...(body.stopGraceSeconds === undefined
            ? {}
            : { gracefulShutdownSeconds: body.stopGraceSeconds }),
    }
}

/**
 * The exact `builderConfig` a save stores, rendered as YAML for review. It is
 * read-only on purpose: the typed controls are the editor, so a YAML edit can
 * never send a partial PATCH.
 */
export function draftToBuilderConfigYaml(draft: RuntimeDraft): string {
    return toYaml(draftToBuilderConfigPayload(draft) as unknown as YamlValue)
}
