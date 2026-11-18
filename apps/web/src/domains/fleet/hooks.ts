'use client'

import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/domains/shared/helpers'

import { fleetEndpoints } from './endpoints'
import { fleetInvalidations } from './invalidations'

const enhancedFleet = wrapWithInvalidations(fleetEndpoints, fleetInvalidations)

export function useFleetServers(options?: { enabled?: boolean }) {
    return useQuery({
        ...fleetEndpoints.listServers.queryOptions({ input: {} }),
        enabled: options?.enabled ?? true,
        refetchInterval: false,
    })
}

/**
 * The same read, SUSPENDING instead of returning `isPending`.
 *
 * A page that streams its server loader puts this component behind a `<Suspense>`
 * boundary: the hook awaits the promise the server already serialized for this
 * cache entry, so nothing is fetched twice and the page shell renders first. The
 * plain variant stays for callers that must handle their own loading state.
 */
export function useFleetServersSuspense() {
    return useSuspenseQuery(
        fleetEndpoints.listServers.queryOptions({ input: {} })
    )
}

/**
 * The node's sampled resource history. One window per read; the API buckets it,
 * so a gap in the samples arrives as a `null` point rather than a zero.
 */
export function useFleetMetricsHistory(
    input: { serverNodeId: string; windowMinutes?: number },
    options?: { enabled?: boolean }
) {
    return useQuery({
        ...fleetEndpoints.metricsHistory.queryOptions({
            input: {
                serverNodeId: input.serverNodeId,
                windowMinutes: input.windowMinutes ?? 60,
            },
        }),
        enabled: options?.enabled ?? true,
        refetchInterval: 60_000,
    })
}

export function useFleetAllocations(
    input?: {
        serverNodeId?: string
    },
    options?: { enabled?: boolean }
) {
    return useQuery(
        fleetEndpoints.listAllocations.queryOptions({
            input: {
                query: {
                    serverNodeId: input?.serverNodeId,
                },
            },
            enabled: options?.enabled ?? true,
            refetchInterval: false,
        })
    )
}

export function useMyFleetAllocations(options?: { enabled?: boolean }) {
    return useQuery({
        ...fleetEndpoints.listMyAllocations.queryOptions({ input: {} }),
        enabled: options?.enabled ?? true,
        refetchInterval: false,
    })
}

export function useCheckMyFleetAdmission() {
    return useMutation(fleetEndpoints.checkMyAdmission.mutationOptions())
}

export function useMyFleetAdmissionRequests(
    input?: {
        status?: 'pending' | 'approved' | 'rejected' | 'cancelled'
    },
    options?: { enabled?: boolean }
) {
    return useQuery(
        fleetEndpoints.listMyAdmissionRequests.queryOptions({
            input: {
                query: {
                    status: input?.status,
                },
            },
            enabled: options?.enabled ?? true,
            refetchInterval: false,
        })
    )
}

export function useFleetAdmissionRequests(
    input?: {
        status?: 'pending' | 'approved' | 'rejected' | 'cancelled'
    },
    options?: { enabled?: boolean }
) {
    return useQuery(
        fleetEndpoints.listAdmissionRequests.queryOptions({
            input: {
                query: {
                    status: input?.status,
                },
            },
            enabled: options?.enabled ?? true,
            refetchInterval: false,
        })
    )
}

export function useCreateMyFleetAdmissionRequest() {
    return useMutation(
        fleetEndpoints.createMyAdmissionRequest.mutationOptions({
            onSuccess:
                enhancedFleet.createMyAdmissionRequest.withInvalidationOnSuccess(),
        })
    )
}

export function useResolveFleetAdmissionRequest() {
    return useMutation(
        fleetEndpoints.resolveAdmissionRequest.mutationOptions({
            onSuccess:
                enhancedFleet.resolveAdmissionRequest.withInvalidationOnSuccess(),
        })
    )
}

export function useUpsertFleetAllocation() {
    return useMutation(
        fleetEndpoints.upsertAllocation.mutationOptions({
            onSuccess:
                enhancedFleet.upsertAllocation.withInvalidationOnSuccess(),
        })
    )
}

export function useDeleteFleetAllocation() {
    return useMutation(
        fleetEndpoints.deleteAllocation.mutationOptions({
            onSuccess:
                enhancedFleet.deleteAllocation.withInvalidationOnSuccess(),
        })
    )
}

export function useSetFleetServerCapacity() {
    return useMutation(
        fleetEndpoints.setServerCapacity.mutationOptions({
            onSuccess:
                enhancedFleet.setServerCapacity.withInvalidationOnSuccess(),
        })
    )
}
