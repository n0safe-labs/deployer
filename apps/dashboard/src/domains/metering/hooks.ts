'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { UsageRange } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * Data hooks for the Metering screen. The runtime samples and the project quota
 * rows arrive in one call; saving a quota refetches the whole section.
 */
const METERING = [orpc.metering.key()] as const

export function useMetering(range: UsageRange) {
    return useQuery({
        ...orpc.metering.get.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

export function useUpdateMeteringQuota() {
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
        }) => orpcClient.metering.quotaUpdate(input),
        invalidate: METERING,
    })
}
