'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { useQuery } from '@/lib/query'

import { healthEndpoints } from './endpoints'

export type RuntimeAppHealthHistoryInput = {
    readonly serviceId: string
    readonly deploymentId?: string
    readonly environment?: string
    readonly limit?: number
}

/** One service's tenant-scoped runtime health report history. */
export function useRuntimeAppHealthHistory(
    input: RuntimeAppHealthHistoryInput
) {
    return useQuery({
        ...healthEndpoints.runtimeAppHealthHistory.queryOptions({
            input: { query: input },
        }),
        placeholderData: keepPreviousData,
    })
}
