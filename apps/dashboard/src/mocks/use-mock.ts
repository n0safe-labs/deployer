'use client'

import {
    keepPreviousData,
    useQuery,
    type QueryKey,
    type UseQueryResult,
} from '@tanstack/react-query'

import { useMutationToast } from '@/lib/use-mutation-toast'

import { wait } from './store'

/**
 * Query + mutation helpers for preview data.
 *
 * They behave like the real hooks (a first load with a skeleton, a refetch that keeps rows on
 * screen, a mutation with a toast), so a screen written against them swaps to the real procedure
 * by changing one line. The query key is namespaced `mock` so nothing real is invalidated by it.
 */

const DEFAULT_LATENCY = 280

export function useMockQuery<T>(
    key: QueryKey,
    read: () => T,
    options: {
        latency?: number
        refetchInterval?: number
        enabled?: boolean
    } = {}
): UseQueryResult<T> {
    return useQuery({
        queryKey: ['mock', ...key],
        queryFn: async () => {
            await wait(options.latency ?? DEFAULT_LATENCY)
            return read()
        },
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? true,
        ...(options.refetchInterval === undefined
            ? {}
            : { refetchInterval: options.refetchInterval }),
        // A preview never fails and never goes stale on its own.
        retry: false,
        staleTime: options.refetchInterval ?? 60_000,
    })
}

export function useMockMutation<TVariables, TData = void>(options: {
    /** The button's verb ("Add variable"). */
    label: string
    /** Past tense for the toast ("Variable added"). */
    success: string | ((data: TData, variables: TVariables) => string)
    run: (variables: TVariables) => TData | Promise<TData>
    /** Preview query keys to refetch (the part after `mock`). */
    invalidate?: readonly QueryKey[]
    onSuccess?: (data: TData, variables: TVariables) => void
    latency?: number
}) {
    // Every one of these writes to an in-memory store: true for the session, gone on reload.
    // The toast used to read like a real save ("Build settings saved"), which is the one thing
    // a preview must not do. Say so, once, in every mocked mutation.
    const successMessage =
        typeof options.success === 'function'
            ? options.success
            : () => options.success as string
    return useMutationToast<TData, Error, TVariables>({
        label: options.label,
        success: (data: TData, variables: TVariables) =>
            `${successMessage(data, variables)} · preview only, resets on reload`,
        mutationFn: async (variables) => {
            await wait(options.latency ?? 420)
            return options.run(variables)
        },
        invalidate: (options.invalidate ?? []).map(
            (key) => ['mock', ...key] as const
        ),
        onSuccess: (data, variables) => {
            options.onSuccess?.(data, variables)
        },
    })
}
