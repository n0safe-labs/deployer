'use client'

import {
    useQuery,
    useQueryClient,
    type QueryKey,
    type UseQueryOptions,
} from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import type { StreamConnectionStatus } from '@/components/dashboard/freshness'

/**
 * Subscribe to an existing oRPC stream and invalidate REST caches per event.
 *
 * The stream carries tiny events (`projectUpdated`, `deploymentTriggered`,
 * `logAppended`, …), not rows: patching a filtered list from them would mean
 * duplicating every filter client-side. Invalidation keeps the list the single
 * source of truth and lets TanStack refetch the exact inputs on screen.
 *
 * The stream key is never in `invalidate` — refetching it would restart the
 * subscription and replay its history.
 */
export function useStreamedInvalidation<TEvent>(
    options: UseQueryOptions<TEvent[]>,
    invalidate: readonly QueryKey[],
    enabled = true
): {
    status: StreamConnectionStatus
    lastEventAt: number | null
    error: Error | null
} {
    const queryClient = useQueryClient()
    const query = useQuery<TEvent[]>({
        ...options,
        enabled: enabled && options.enabled !== false,
    })

    const seenRef = useRef(0)
    // An inline `invalidate` array is a new identity every render; its CONTENT is
    // what the effect must depend on.
    const invalidateKey = invalidate.map((key) => JSON.stringify(key)).join('|')

    useEffect(() => {
        const events = query.data ?? []
        if (events.length < seenRef.current) seenRef.current = 0
        if (events.length === seenRef.current) return
        seenRef.current = events.length
        for (const queryKey of invalidate) {
            void queryClient.invalidateQueries({ queryKey })
        }
        // `invalidateKey` stands in for the array identity; `query.data` for the count.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query.data, invalidateKey, queryClient])

    const status: StreamConnectionStatus = !enabled
        ? 'disconnected'
        : query.isError
          ? 'error'
          : query.fetchStatus === 'fetching'
            ? 'connected'
            : query.isLoading
              ? 'connecting'
              : 'disconnected'

    return {
        status,
        lastEventAt: query.dataUpdatedAt > 0 ? query.dataUpdatedAt : null,
        error: query.error,
    }
}
