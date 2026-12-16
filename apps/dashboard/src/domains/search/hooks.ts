'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    SearchKind,
    SearchResponse,
} from '@deployer/bff-contracts/modules/search'

import { useQuery } from '@/lib/query/tanstack'

import { searchEndpoints } from './endpoints'
import { emptySearchResponse } from './models'

/**
 * One palette search (`GET /search?q=&limitPerKind=`).
 *
 * An empty (or whitespace-only) query settles locally to the empty
 * answer: it never reaches the network, so merely opening the palette
 * cannot fire a search. `limitPerKind` is omitted when the caller does
 * not bound it, leaving the server default in charge.
 */
export async function searchResources(
    q: string,
    limitPerKind?: number,
    options?: { signal?: AbortSignal }
): Promise<SearchResponse> {
    const query = q.trim()
    if (query === '') return emptySearchResponse(q)
    return searchEndpoints.search.call(
        {
            query: {
                q: query,
                ...(limitPerKind === undefined ? {} : { limitPerKind }),
            },
        },
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

/**
 * The palette's search read, keyed by the debounced query the caller
 * commits: a new query keeps the previous results on screen while the
 * next ones load (`keepPreviousData`, the ledger convention), and an
 * empty query is disabled outright — the empty state is favourites and
 * recents, not a search.
 */
export function useResourceSearch(
    q: string,
    options: {
        limitPerKind?: number
        kind?: SearchKind
        projectId?: string
        offset?: number
        limit?: number
        enabled?: boolean
    } = {}
) {
    const query = q.trim()
    return useQuery({
        ...searchEndpoints.search.queryOptions({
            input: {
                query: {
                    q: query,
                    ...(options.limitPerKind === undefined
                        ? {}
                        : { limitPerKind: options.limitPerKind }),
                    ...(options.kind === undefined
                        ? {}
                        : { kind: options.kind }),
                    ...(options.projectId === undefined ||
                    options.projectId === ''
                        ? {}
                        : { projectId: options.projectId }),
                    ...(options.offset === undefined
                        ? {}
                        : { offset: options.offset }),
                    ...(options.limit === undefined
                        ? {}
                        : { limit: options.limit }),
                },
            },
        }),
        enabled: query !== '' && (options.enabled ?? true),
        placeholderData: keepPreviousData,
    })
}
