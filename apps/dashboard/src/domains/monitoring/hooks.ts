'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    HeartbeatMonitorCreate,
    HeartbeatMonitorUpdate,
} from '@deployer/bff-contracts/modules/monitors'

import { useQuery } from '@/lib/query'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'

import { heartbeatMonitorEndpoints } from './endpoints'
import { heartbeatMonitorInvalidations } from './invalidations'

function useEnhanced() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        heartbeatMonitorEndpoints,
        heartbeatMonitorInvalidations,
        queryClient
    )
}

/** One-shot reads: refresh by button or after a mutation; no polling loop. */
export function useHeartbeatMonitors() {
    return useQuery({
        ...heartbeatMonitorEndpoints.list.queryOptions(),
    })
}

export function useHeartbeatEvaluatorStatus() {
    return useQuery({
        ...heartbeatMonitorEndpoints.status.queryOptions(),
    })
}

export function useHeartbeatMonitorHistory(monitorId: string | null) {
    return useQuery({
        ...heartbeatMonitorEndpoints.history.queryOptions({
            input: {
                params: { id: monitorId ?? '' },
                query: { limit: 50 },
            },
        }),
        enabled: monitorId !== null,
    })
}

export function useHeartbeatMonitorTimeline(monitorId: string | null) {
    return useQuery({
        ...heartbeatMonitorEndpoints.timeline.queryOptions({
            input: {
                params: { id: monitorId ?? '' },
                query: { limit: 50 },
            },
        }),
        enabled: monitorId !== null,
    })
}

export function useCreateHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (body: HeartbeatMonitorCreate) =>
            heartbeatMonitorEndpoints.create.call(body),
        onSuccess: enhanced.create.withInvalidationOnSuccess(),
    })
}

export function useUpdateHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly body: HeartbeatMonitorUpdate
        }) =>
            heartbeatMonitorEndpoints.update.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(),
    })
}

export function useDeleteHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (id: string) =>
            heartbeatMonitorEndpoints.delete.call({ params: { id } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(),
    })
}

export function usePauseHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (id: string) =>
            heartbeatMonitorEndpoints.pause.call({ params: { id } }),
        onSuccess: enhanced.pause.withInvalidationOnSuccess(),
    })
}

export function useResumeHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (id: string) =>
            heartbeatMonitorEndpoints.resume.call({ params: { id } }),
        onSuccess: enhanced.resume.withInvalidationOnSuccess(),
    })
}

export function useRevokeHeartbeatMonitor() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (id: string) =>
            heartbeatMonitorEndpoints.revoke.call({ params: { id } }),
        onSuccess: enhanced.revoke.withInvalidationOnSuccess(),
    })
}

export function useRotateHeartbeatToken() {
    const enhanced = useEnhanced()
    return useMutation({
        mutationFn: (id: string) =>
            heartbeatMonitorEndpoints.rotateToken.call({ params: { id } }),
        onSuccess: enhanced.rotateToken.withInvalidationOnSuccess(),
    })
}
