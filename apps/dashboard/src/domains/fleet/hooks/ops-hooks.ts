'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { fleetEndpoints } from '../endpoints'
import { fleetInvalidations } from '../invalidations'

export type {
    FleetEngineEvent,
    FleetEngineEventSource,
    FleetServiceOperation,
    FleetServiceProvenance,
    FleetTaskHistoryItem,
    FleetTasks,
} from '@deployer/bff-contracts'
export type {
    FleetEventRetention,
    FleetImageScanPolicy,
    FleetImageScanRollup,
} from '@deployer/bff-contracts'

// ─── Reads ──────────────────────────────────────────────────────────────────

export function useFleetTasks(args: {
    q: string
    nodeId?: string | undefined
    serviceId?: string | undefined
    taskId?: string | undefined
    state?: string | undefined
    eventKind?: 'observed' | 'state-change' | undefined
    since?: string | undefined
    limit: number
    offset: number
}) {
    return useQuery({
        ...fleetEndpoints.tasks.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.q.trim() === '' ? {} : { q: args.q.trim() }),
                    ...(args.nodeId === undefined || args.nodeId === ''
                        ? {}
                        : { nodeId: args.nodeId }),
                    ...(args.serviceId === undefined || args.serviceId === ''
                        ? {}
                        : { serviceId: args.serviceId }),
                    ...(args.taskId === undefined || args.taskId === ''
                        ? {}
                        : { taskId: args.taskId }),
                    ...(args.state === undefined || args.state === ''
                        ? {}
                        : { state: args.state }),
                    ...(args.eventKind === undefined
                        ? {}
                        : { eventKind: args.eventKind }),
                    ...(args.since === undefined || args.since === ''
                        ? {}
                        : { since: args.since }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetServiceProvenance(args: {
    serviceId?: string | undefined
    action?: string | undefined
    nodeId?: string | undefined
    limit: number
    offset: number
}) {
    return useQuery({
        ...fleetEndpoints.serviceProvenance.queryOptions({
            input: {
                query: {
                    limit: args.limit,
                    offset: args.offset,
                    ...(args.serviceId === undefined || args.serviceId === ''
                        ? {}
                        : { serviceId: args.serviceId }),
                    ...(args.action === undefined || args.action === ''
                        ? {}
                        : { action: args.action }),
                    ...(args.nodeId === undefined || args.nodeId === ''
                        ? {}
                        : { nodeId: args.nodeId }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useFleetEventRetention() {
    return useQuery({
        ...fleetEndpoints.eventRetention.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useFleetImageScanPolicy() {
    return useQuery({
        ...fleetEndpoints.imageScanPolicy.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useFleetImageScanRollup() {
    return useQuery({
        ...fleetEndpoints.imageScanRollup.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

// ─── Mutations ──────────────────────────────────────────────────────────────

export function useForceUpdateSwarmService() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Force update',
        success: (data) =>
            `Force update #${String(data.forceUpdate)} applied; new tasks will start`,
        mutationFn: (serviceId: string) =>
            fleetEndpoints.forceUpdateSwarmService.call({ serviceId }),
        onSuccess: enhanced.forceUpdateSwarmService.withInvalidationOnSuccess(),
    })
}

export function useUpdateEventRetention() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save event retention',
        success: (data) =>
            `Events older than ${String(data.retentionDays)} ${data.retentionDays === 1 ? 'day' : 'days'} will be pruned`,
        mutationFn: (retentionDays: number) =>
            fleetEndpoints.updateEventRetention.call({ retentionDays }),
        onSuccess: enhanced.updateEventRetention.withInvalidationOnSuccess(),
    })
}

export function useUpdateFleetImageScanPolicy() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save image scan policy',
        success: 'Image scan policy saved',
        mutationFn: (input: {
            rescanEnabled: boolean
            rescanMaxAgeHours: number
            historyRetentionDays: number
            historyMaxEntriesPerImage: number
        }) => fleetEndpoints.updateImageScanPolicy.call(input),
        onSuccess: enhanced.updateImageScanPolicy.withInvalidationOnSuccess(),
    })
}
