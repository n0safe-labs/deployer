'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    KubernetesClusterCreateBody,
    KubernetesClusterUpdateBody,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { fleetEndpoints } from '../endpoints'
import { fleetInvalidations } from '../invalidations'

/**
 * Data hooks for Settings → Kubernetes.
 *
 * The BFF composes the runtime registry into the screen shape; the list never
 * carries a token or a CA. Every write invalidates the whole small scope so the
 * table and the edited row agree after a save, a probe or a removal.
 */
export function useKubernetesClusters() {
    return useQuery({
        ...fleetEndpoints.kubernetesList.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        // A probe is explicit; opening the screen is a read, not a health check.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useCreateKubernetesCluster() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Add cluster',
        success: (created) => `${created.name} added`,
        mutationFn: (input: KubernetesClusterCreateBody) =>
            fleetEndpoints.kubernetesCreate.call(input),
        onSuccess: enhanced.kubernetesCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdateKubernetesCluster() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Save cluster',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (input: {
            clusterId: string
            body: KubernetesClusterUpdateBody
        }) =>
            fleetEndpoints.kubernetesUpdate.call({
                params: { clusterId: input.clusterId },
                body: input.body,
            }),
        onSuccess: enhanced.kubernetesUpdate.withInvalidationOnSuccess(),
    })
}

export function useRemoveKubernetesCluster() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Remove cluster',
        success: 'Cluster removed',
        mutationFn: (clusterId: string) =>
            fleetEndpoints.kubernetesRemove.call({ params: { clusterId } }),
        onSuccess: enhanced.kubernetesRemove.withInvalidationOnSuccess(),
    })
}

export function useProbeKubernetesCluster() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        fleetEndpoints,
        fleetInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Probe cluster',
        success: (probed) =>
            probed.status === 'ready'
                ? `${probed.name} is reachable`
                : `${probed.name} is ${probed.status}`,
        mutationFn: (clusterId: string) =>
            fleetEndpoints.kubernetesProbe.call({ params: { clusterId } }),
        onSuccess: enhanced.kubernetesProbe.withInvalidationOnSuccess(),
    })
}
