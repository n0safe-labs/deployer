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
 * (`deploymentStrategy` + `builderConfig.strategy*`). There is still no per-service-volume
 * procedure, so that panel says "not served" instead of running on samples. Placement
 * constraints are not stored either, which is why `eligible` is null in the payload.
 */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { validateLimits } from './model'

import type {
    ServiceRuntimeOverview,
    ServiceRuntimePlacement,
    ServiceRuntimeSaveBody,
} from '@deployer/bff-contracts'

const runtimeKey = (serviceId: string) => [['service-runtime', serviceId]] as const

export function useRuntimeOverview(serviceId: string, options: { enabled?: boolean } = {}) {
    return useQuery({
        ...orpc.serviceRuntime.overview.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useRuntimePlacement(serviceId: string) {
    return useQuery({
        ...orpc.serviceRuntime.placement.queryOptions({
            input: { params: { serviceId } },
        }),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

export function useSaveRuntime(serviceId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Save runtime settings',
        success: 'Runtime settings saved. They apply on the next rollout.',
        mutationFn: (body: ServiceRuntimeSaveBody) =>
            orpcClient.serviceRuntime.save({ params: { serviceId }, body }),
        invalidate: [orpc.serviceRuntime.key(), orpc.services.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: runtimeKey(serviceId) })
        },
    })
}

export function useScaleRuntime(serviceId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Scale service',
        success: (data) =>
            `Now running ${String(data.runningReplicas)} of ${String(data.replicas)} ${data.replicas === 1 ? 'task' : 'tasks'}`,
        mutationFn: (replicas: number) =>
            orpcClient.serviceRuntime.scale({
                params: { serviceId },
                body: { replicas },
            }),
        invalidate: [orpc.serviceRuntime.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: runtimeKey(serviceId) })
        },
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
    return useMutationToast({
        label: 'Restart service',
        success: (data) => data.message,
        mutationFn: () =>
            orpcClient.serviceRuntime.restart({ params: { serviceId } }),
        invalidate: [
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        onSuccess: (data) => {
            void queryClient.invalidateQueries({ queryKey: runtimeKey(serviceId) })
            options.onStarted?.(data.releaseId)
        },
    })
}

/**
 * Scale the latest successful release to zero (preview lifecycle). The image and
 * manifest are kept; waking replays them without a build.
 */
export function useSleepPreview(serviceId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Sleep preview',
        success: () => 'Preview scaled to zero. The next visit wakes it.',
        mutationFn: () =>
            orpcClient.serviceRuntime.sleepPreview({
                params: { serviceId },
                body: {},
            }),
        invalidate: [
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: runtimeKey(serviceId) })
        },
    })
}

export function useWakePreview(
    serviceId: string,
    options: { onStarted?: (releaseId: string) => void } = {}
) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Wake preview',
        success: (data) => data.message,
        mutationFn: () =>
            orpcClient.serviceRuntime.wakePreview({
                params: { serviceId },
                body: {},
            }),
        invalidate: [
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        onSuccess: (data) => {
            void queryClient.invalidateQueries({ queryKey: runtimeKey(serviceId) })
            options.onStarted?.(data.deploymentId)
        },
    })
}

export type { ServiceRuntimeOverview, ServiceRuntimePlacement }

// ── draft ────────────────────────────────────────────────────────────────────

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
    /** Rollout sequence the next release uses. */
    strategy: 'rolling' | 'recreate' | 'blue-green' | 'canary'
    progressDeadlineSeconds: number
    drainSeconds: number
    canaryPauseSeconds: number
    maxUnavailable: number
    maxSurge: number
    /** Environment name → mode, or '' to inherit the service default. */
    environmentStrategies: Record<string, string>
}

export interface RuntimeDraftErrors {
    replicas?: string
    cpu?: string
    memory?: string
    maxRetries?: string
    gracefulShutdown?: string
    progressDeadline?: string
    drain?: string
    canaryPause?: string
    surge?: string
}

/** The stored config, with the two unset values filled by the runner's documented defaults. */
export function draftFromOverview(overview: ServiceRuntimeOverview): RuntimeDraft {
    return {
        replicas: overview.replicas,
        cpuLimit: overview.resources.cpuLimit,
        cpuReservation: overview.resources.cpuReservation,
        memoryLimitMiB: overview.resources.memoryLimitMiB,
        memoryReservationMiB: overview.resources.memoryReservationMiB,
        restartCondition: overview.restartPolicy.condition,
        maxAttempts: overview.restartPolicy.maxAttempts ?? 0,
        startCommand: overview.process.startCommand ?? '',
        gracefulShutdownSeconds: overview.process.gracefulShutdownSeconds ?? 30,
        strategy: overview.deploymentStrategy.mode,
        progressDeadlineSeconds:
            overview.deploymentStrategy.options.progressDeadlineSeconds ?? 900,
        drainSeconds: overview.deploymentStrategy.options.drainSeconds ?? 10,
        canaryPauseSeconds:
            overview.deploymentStrategy.options.canaryPauseSeconds ?? 15,
        maxUnavailable:
            overview.deploymentStrategy.options.maxUnavailable ?? 0,
        maxSurge: overview.deploymentStrategy.options.maxSurge ?? 1,
        environmentStrategies: Object.fromEntries(
            ['production', 'staging', 'preview', 'development'].map(
                (environment) => [
                    environment,
                    overview.deploymentStrategy.perEnvironment[environment] ?? '',
                ]
            )
        ),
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
    if (draft.gracefulShutdownSeconds < 0 || draft.gracefulShutdownSeconds > 600) {
        errors.gracefulShutdown = 'Enter a delay between 0 and 600 seconds'
    }
    if (draft.progressDeadlineSeconds < 1) {
        errors.progressDeadline = 'Enter at least 1 second'
    }
    if (draft.drainSeconds < 0) errors.drain = 'Enter 0 or more seconds'
    if (draft.canaryPauseSeconds < 0) {
        errors.canaryPause = 'Enter 0 or more seconds'
    }
    if (draft.maxUnavailable < 0 || draft.maxSurge < 0) {
        errors.surge = 'Enter 0 or more'
    }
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
        builderConfig: {
            startCommand: draft.startCommand,
            gracefulShutdownSeconds: draft.gracefulShutdownSeconds,
            strategy: draft.strategy,
            strategyOptions: {
                progressDeadlineSeconds: draft.progressDeadlineSeconds,
                drainSeconds: draft.drainSeconds,
                canaryPauseSeconds: draft.canaryPauseSeconds,
                maxUnavailable: draft.maxUnavailable,
                maxSurge: draft.maxSurge,
            },
            environmentStrategies: Object.fromEntries(
                Object.entries(draft.environmentStrategies).filter(
                    (entry): entry is [string, 'rolling' | 'recreate' | 'blue-green' | 'canary'] =>
                        entry[1] === 'rolling' ||
                        entry[1] === 'recreate' ||
                        entry[1] === 'blue-green' ||
                        entry[1] === 'canary'
                )
            ),
        },
    }
}
