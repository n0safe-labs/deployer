'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    KubernetesClusterCreateBody,
    KubernetesClusterUpdateBody,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Data hooks for Settings → Kubernetes.
 *
 * The BFF composes the runtime registry into the screen shape; the list never
 * carries a token or a CA. Every write invalidates the whole small scope so the
 * table and the edited row agree after a save, a probe or a removal.
 */
const SCOPE = [orpc.kubernetes.key()] as const

export function useKubernetesClusters() {
    return useQuery({
        ...orpc.kubernetes.list.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        // A probe is explicit; opening the screen is a read, not a health check.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useCreateKubernetesCluster() {
    return useMutationToast({
        label: 'Add cluster',
        success: (created) => `${created.name} added`,
        mutationFn: (input: KubernetesClusterCreateBody) =>
            orpcClient.kubernetes.create(input),
        invalidate: SCOPE,
    })
}

export function useUpdateKubernetesCluster() {
    return useMutationToast({
        label: 'Save cluster',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (input: {
            clusterId: string
            body: KubernetesClusterUpdateBody
        }) =>
            orpcClient.kubernetes.update({
                params: { clusterId: input.clusterId },
                body: input.body,
            }),
        invalidate: SCOPE,
    })
}

export function useRemoveKubernetesCluster() {
    return useMutationToast({
        label: 'Remove cluster',
        success: 'Cluster removed',
        mutationFn: (clusterId: string) =>
            orpcClient.kubernetes.remove({ params: { clusterId } }),
        invalidate: SCOPE,
    })
}

export function useProbeKubernetesCluster() {
    return useMutationToast({
        label: 'Probe cluster',
        success: (probed) =>
            probed.status === 'ready'
                ? `${probed.name} is reachable`
                : `${probed.name} is ${probed.status}`,
        mutationFn: (clusterId: string) =>
            orpcClient.kubernetes.probe({ params: { clusterId } }),
        invalidate: SCOPE,
    })
}
