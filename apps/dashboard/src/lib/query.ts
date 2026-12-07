'use client'

import {
    useInfiniteQuery as useTanStackInfiniteQuery,
    useQueries as useTanStackQueries,
    useQuery as useTanStackQuery,
} from '@tanstack/react-query'

import type {
    InfiniteQueryObserverResult,
    QueryClient,
    QueryKey,
    QueryObserverResult,
    UseInfiniteQueryOptions,
    UseQueryOptions,
} from '@tanstack/react-query'

/**
 * TanStack Query hooks with the result type the query actually has.
 *
 * oRPC's `queryOptions()` is wrapped in `NoInfer`, which makes TypeScript resolve
 * `useQuery`'s "initialData is defined" overload: `data` is typed as always present and
 * `isPending` as always false, even though a query starts with neither. Casting the result
 * here keeps the standard hook signature (and every caller's pending/error handling) honest.
 */
export function useQuery<
    TQueryFnData = unknown,
    TError = Error,
    TData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
>(
    options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
    queryClient?: QueryClient
): QueryObserverResult<TData, TError> {
    return useTanStackQuery(options, queryClient)
}

export function useInfiniteQuery<
    TQueryFnData = unknown,
    TError = Error,
    TData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = unknown,
>(
    options: UseInfiniteQueryOptions<
        TQueryFnData,
        TError,
        TData,
        TQueryKey,
        TPageParam
    >,
    queryClient?: QueryClient
): InfiniteQueryObserverResult<TData, TError> {
    return useTanStackInfiniteQuery(options, queryClient)
}

export function useQueries<
    TQueryFnData = unknown,
    TError = Error,
    TData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
>(
    options: {
        queries: readonly UseQueryOptions<
            TQueryFnData,
            TError,
            TData,
            TQueryKey
        >[]
    },
    queryClient?: QueryClient
): QueryObserverResult<TData, TError>[] {
    return useTanStackQueries(options, queryClient)
}
