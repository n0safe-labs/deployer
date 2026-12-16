'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    ServiceObservabilityMetricHistoryQuery,
    ServiceObservabilityTraceQuery,
} from '@deployer/bff-contracts/modules/services/service-observability'

import { useQuery } from '@/lib/query'

import { metricsHistoryEndpoints } from './endpoints'

export function useServiceMetricHistory(
    input: {
        readonly serviceId: string
        readonly query: ServiceObservabilityMetricHistoryQuery
    } | null
) {
    return useQuery({
        ...metricsHistoryEndpoints.metricsHistory.queryOptions({
            input: {
                params: { serviceId: input?.serviceId ?? '' },
                query: input?.query ?? {
                    from: new Date(0),
                    to: new Date(0),
                    stepSeconds: 300,
                },
            },
        }),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

export function useServiceTraceQuery(
    input: {
        readonly serviceId: string
        readonly query: ServiceObservabilityTraceQuery
    } | null
) {
    return useQuery({
        ...metricsHistoryEndpoints.traceQuery.queryOptions({
            input: {
                params: { serviceId: input?.serviceId ?? '' },
                query: input?.query ?? { limit: 50 },
            },
        }),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}
