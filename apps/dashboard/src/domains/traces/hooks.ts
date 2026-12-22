'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { TracesSearchQuery } from '@deployer/bff-contracts/modules/traces/traces'

import { useQuery } from '@/lib/query'

import { tracesEndpoints } from './endpoints'
import { defaultTraceSearchQuery } from './model'

/** The persisted trace store availability; refreshed explicitly, never polled. */
export function useTracesStatus() {
    return useQuery({
        ...tracesEndpoints.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
    })
}

/** One bounded trace search; disabled until the caller provides a query. */
export function useTracesSearch(query: TracesSearchQuery | null) {
    return useQuery({
        ...tracesEndpoints.search.queryOptions({
            input: query ?? defaultTraceSearchQuery,
        }),
        enabled: query !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 10_000,
    })
}

/** One trace detail; disabled when no trace is selected. */
export function useTraceDetail(traceId: string | null) {
    return useQuery({
        ...tracesEndpoints.get.queryOptions({
            input: { params: { traceId: traceId ?? '' } },
        }),
        enabled: traceId !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 10_000,
    })
}
