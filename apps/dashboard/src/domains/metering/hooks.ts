'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { UsageRange } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { meteringEndpoints } from './endpoints'
import { meteringInvalidations } from './invalidations'

/**
 * Data hooks for the Metering screen. The runtime samples and the project quota
 * rows arrive in one call; saving a quota refetches the whole section.
 */
export function useMetering(range: UsageRange) {
    return useQuery({
        ...meteringEndpoints.get.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

export function useUpdateMeteringQuota() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        meteringEndpoints,
        meteringInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save quota',
        success: 'Project quota saved',
        mutationFn: (input: {
            projectId: string
            planId?: 'free' | 'starter' | 'team' | 'enterprise'
            maxCpuLimit?: string | null
            maxMemoryLimit?: string | null
            maxReplicasPerService?: number | null
            maxServicesPerProject?: number
            maxStorageBytes?: number | null
        }) => meteringEndpoints.quotaUpdate.call(input),
        onSuccess: enhanced.quotaUpdate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}
