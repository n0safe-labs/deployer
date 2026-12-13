'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { NetworkSwarmData } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { swarmEndpoints } from './endpoints'
import { swarmInvalidations } from './invalidations'

/**
 * Swarm secrets/configs.
 *
 * The list is redacted by construction: the contract has no value field, so no
 * hook here can hand one to a component. The writes accept a value and return a
 * summary; that asymmetry is the point.
 */

export function useSwarmData() {
    return useQuery({
        ...swarmEndpoints.swarmData.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useCreateSwarmData() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        swarmEndpoints,
        swarmInvalidations,
        qc
    )
    return useMutationToast({
        ...swarmEndpoints.swarmDataCreate.mutationOptions(),
        onSuccess: enhanced.swarmDataCreate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Create swarm data',
        success: (row: NetworkSwarmData) => `Created ${row.kind} ${row.name}`,
    })
}

export function useRotateSwarmData() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        swarmEndpoints,
        swarmInvalidations,
        qc
    )
    return useMutationToast({
        ...swarmEndpoints.swarmDataRotate.mutationOptions(),
        onSuccess: enhanced.swarmDataRotate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Rotate swarm data',
        success: (result) =>
            result.updatedServices.length === 0
                ? `Created ${result.name}; no service mounted the old value`
                : `Rotated to ${result.name} and repointed ${String(result.updatedServices.length)} ${result.updatedServices.length === 1 ? 'service' : 'services'}`,
    })
}

export function useRemoveSwarmData() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        swarmEndpoints,
        swarmInvalidations,
        qc
    )
    return useMutationToast({
        ...swarmEndpoints.swarmDataRemove.mutationOptions(),
        onSuccess: enhanced.swarmDataRemove.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Remove swarm data',
        success: 'Removed',
    })
}

export function useMountSwarmData() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        swarmEndpoints,
        swarmInvalidations,
        qc
    )
    return useMutationToast({
        ...swarmEndpoints.swarmDataMount.mutationOptions(),
        onSuccess: enhanced.swarmDataMount.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Mount swarm data',
        success: (result) => `Mounted on ${result.serviceName}`,
    })
}

export function useUnmountSwarmData() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        swarmEndpoints,
        swarmInvalidations,
        qc
    )
    return useMutationToast({
        ...swarmEndpoints.swarmDataUnmount.mutationOptions(),
        onSuccess: enhanced.swarmDataUnmount.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        label: 'Unmount swarm data',
        success: (result) => `Unmounted from ${result.serviceName}`,
    })
}
