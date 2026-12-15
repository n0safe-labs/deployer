'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { LogsExplorerQuery } from '@deployer/bff-contracts/modules/logs'

import { useInfiniteQuery, useQuery } from '@/lib/query/tanstack'

import { logsEndpoints } from './endpoints'
import { explorerQuery, logRangeSince, type LogRange } from './model'

/** The visible projects for the project filter and project-scoped saved views. */
export function useLogProjects() {
    return useQuery({
        ...logsEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
    })
}

export interface LogExplorerFilters {
    projectId: string
    serviceIds: readonly string[]
    environment: string
    deploymentId: string
    levels: readonly ('info' | 'warn' | 'error')[]
    streams: readonly ('stdout' | 'stderr')[]
    search: string
    range: LogRange
}

/**
 * The explorer's paged read.
 *
 * Page 0 is the newest window; every later page walks older by `nextCursor`.
 * The screen reverses the page order before flattening so the viewer still reads
 * oldest-first, the direction every other log surface uses.
 */
export function useLogExplorer(filters: LogExplorerFilters, enabled = true) {
    // One window start per selected range: a value computed at render time would
    // change every render and make the query key (and every loaded page) drift.
    const since = useMemo(() => logRangeSince(filters.range), [filters.range])
    const queryClient = useQueryClient()
    const query = useInfiniteQuery({
        ...logsEndpoints.explore.infiniteOptions({
            input: (before: string | undefined) => ({
                query: explorerQuery({
                    ...filters,
                    since,
                    before,
                }) satisfies LogsExplorerQuery,
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
        }),
        enabled,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 15_000,
    })

    return {
        ...query,
        /** Back to the newest window: drop every older page instead of re-reading it. */
        resetToNewest: () =>
            queryClient.resetQueries({
                queryKey: logsEndpoints.explore.key(),
            }),
    }
}
