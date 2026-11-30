'use client'

/**
 * Data hooks for a service's Runtime tab.
 *
 * Real: the service row (replicas, limits and reservations, restart policy, start command,
 * shutdown grace, the health check, retention, declared processes and port mappings), the
 * fleet's live nodes, the save, and scale through the runtime.
 *
 * There is no update-strategy or per-service-volume procedure in the contracts, so the screen
 * says "not served" for those instead of running on samples. Placement constraints are not
 * stored either, which is why `eligible` is null in the payload.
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

export function useRuntimeOverview(serviceId: string) {
    return useQuery({
        ...orpc.serviceRuntime.overview.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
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
}

export interface RuntimeDraftErrors {
    replicas?: string
    cpu?: string
    memory?: string
    maxRetries?: string
    gracefulShutdown?: string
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
        },
    }
}
