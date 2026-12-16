'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    NetworkDockerNetworkConnectInput,
    NetworkDockerNetworkCreateInput,
    NetworkDockerNetworkDisconnectInput,
    NetworkDockerNetworkRemoveInput,
} from '@deployer/bff-contracts'

import { useQuery } from '@/lib/query'
import { orpc } from '@/lib/orpc'

/**
 * Network write hooks call the BFF network namespace directly (`orpc.network.*`) and refresh the
 * fleet networks read. The shared fleet endpoint/invalidation maps are intentionally untouched.
 */
function useNetworkInvalidation() {
    const queryClient = useQueryClient()
    return () => {
        void queryClient.invalidateQueries({
            queryKey: orpc.fleet.swarmNetworks.key(),
        })
        void queryClient.invalidateQueries({
            queryKey: orpc.network.dockerNetworks.key(),
        })
    }
}

/** Containers that can be connected to a network (the picker source). */
export function useNetworkContainerChoices(enabled = true) {
    return useQuery({
        ...orpc.fleet.containers.queryOptions({
            input: {
                query: {
                    limit: 300,
                    offset: 0,
                    sort: 'name',
                    direction: 'asc',
                },
            },
        }),
        enabled,
    })
}

export function useCreateDockerNetwork() {
    const invalidate = useNetworkInvalidation()
    return useMutation({
        mutationFn: (input: NetworkDockerNetworkCreateInput) =>
            orpc.network.createDockerNetwork.call(input),
        onSuccess: invalidate,
    })
}

export function useRemoveDockerNetwork() {
    const invalidate = useNetworkInvalidation()
    return useMutation({
        mutationFn: (input: NetworkDockerNetworkRemoveInput) =>
            orpc.network.removeDockerNetwork.call(input),
        onSuccess: invalidate,
    })
}

export function useConnectDockerNetwork() {
    const invalidate = useNetworkInvalidation()
    return useMutation({
        mutationFn: (input: NetworkDockerNetworkConnectInput) =>
            orpc.network.connectDockerNetwork.call(input),
        onSuccess: invalidate,
    })
}

export function useDisconnectDockerNetwork() {
    const invalidate = useNetworkInvalidation()
    return useMutation({
        mutationFn: (input: NetworkDockerNetworkDisconnectInput) =>
            orpc.network.disconnectDockerNetwork.call(input),
        onSuccess: invalidate,
    })
}
