'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { RequestsQueryInput } from '@deployer/bff-contracts/modules/requests'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * Data hook for the Requests screen.
 *
 * Deliberately no polling: the collector reads the ingress every 10s, and the
 * screen is refetched by an explicit Refresh or by invalidation. A live stream is
 * a separate future feature, not a hidden timer in a table.
 */
const REQUESTS = [orpc.requests.key()] as const

export function useRequests(query: RequestsQueryInput) {
    return useQuery({
        ...orpc.requests.get.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

export { REQUESTS }
