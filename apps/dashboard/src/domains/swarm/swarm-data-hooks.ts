'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { NetworkSwarmData } from '@deployer/bff-contracts'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Swarm secrets/configs.
 *
 * The list is redacted by construction: the contract has no value field, so no
 * hook here can hand one to a component. The writes accept a value and return a
 * summary; that asymmetry is the point.
 */

const NETWORK = [orpc.network.key()] as const

export function useSwarmData() {
    return useQuery({
        ...orpc.network.swarmData.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useCreateSwarmData() {
    return useMutationToast({
        ...orpc.network.createSwarmData.mutationOptions(),
        label: 'Create swarm data',
        success: (row: NetworkSwarmData) => `Created ${row.kind} ${row.name}`,
        invalidate: NETWORK,
    })
}

export function useRotateSwarmData() {
    return useMutationToast({
        ...orpc.network.rotateSwarmData.mutationOptions(),
        label: 'Rotate swarm data',
        success: (result) =>
            result.updatedServices.length === 0
                ? `Created ${result.name}; no service mounted the old value`
                : `Rotated to ${result.name} and repointed ${String(result.updatedServices.length)} ${result.updatedServices.length === 1 ? 'service' : 'services'}`,
        invalidate: NETWORK,
    })
}

export function useRemoveSwarmData() {
    return useMutationToast({
        ...orpc.network.removeSwarmData.mutationOptions(),
        label: 'Remove swarm data',
        success: 'Removed',
        invalidate: NETWORK,
    })
}

export function useMountSwarmData() {
    return useMutationToast({
        ...orpc.network.mountSwarmData.mutationOptions(),
        label: 'Mount swarm data',
        success: (result) => `Mounted on ${result.serviceName}`,
        invalidate: NETWORK,
    })
}

export function useUnmountSwarmData() {
    return useMutationToast({
        ...orpc.network.unmountSwarmData.mutationOptions(),
        label: 'Unmount swarm data',
        success: (result) => `Unmounted from ${result.serviceName}`,
        invalidate: NETWORK,
    })
}
