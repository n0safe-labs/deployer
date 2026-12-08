'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * The operational summary.
 *
 * A durable snapshot: read when the page opens, or when the operator asks for
 * Refresh. There is no stream for this surface, and the page never rereads it on
 * a timer or in a background tab.
 */
export function usePlatformMetrics() {
    return useQuery({
        ...orpc.metrics.summary.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}
