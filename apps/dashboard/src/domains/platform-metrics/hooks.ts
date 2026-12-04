'use client'

import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'

/**
 * The operational summary.
 *
 * Thirty seconds is the floor: a platform snapshot fans out to several
 * services, and the manual Refresh is the preferred way to re-read it. There is
 * no SSE for this surface yet.
 */
export function usePlatformMetrics() {
    return useQuery({
        ...orpc.metrics.summary.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchInterval: 30_000,
    })
}
