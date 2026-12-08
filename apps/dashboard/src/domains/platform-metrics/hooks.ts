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

/**
 * The platform roll-up.
 *
 * The public readiness answer every edge and the CLI already read. The health
 * screen is a view over it; the query is read when the page opens or when the
 * operator asks for Refresh, never on a timer.
 */
export function usePlatformHealth() {
    return useQuery({
        ...orpc.platform.health.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}
