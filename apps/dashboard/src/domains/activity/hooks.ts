'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { activityEndpoints } from './endpoints'
import { activityInvalidations } from './invalidations'
import { activityListInput } from './models'

import type { ActivityFilterState, WatchResourceKind } from './models'

/**
 * The project feed and the caller's watches.
 *
 * ── WHY THERE IS NO INTERVAL ────────────────────────────────────────────────
 * The feed reads on open, on focus, after a filter change (the URL is the
 * state) and after a write invalidates the watches — the house client's
 * defaults. A timer would poll a feed whose writers are other services;
 * new rows arrive on the next read, never on a cadence invented here.
 */

/** One project's feed page: filters ANDed server-side, `total` over the filtered set. */
export function useActivityList(projectId: string, state: ActivityFilterState) {
    return useQuery({
        ...activityEndpoints.list.queryOptions({
            input: { query: activityListInput(projectId, state) },
        }),
        enabled: projectId !== '',
        placeholderData: keepPreviousData,
    })
}

/** The caller's own subscriptions, newest first; `projectId` narrows to one project. */
export function useWatches(
    projectId?: string | null,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...activityEndpoints.watchesList.queryOptions({
            input: {
                query:
                    projectId === undefined ||
                    projectId === null ||
                    projectId === ''
                        ? {}
                        : { projectId },
            } as never,
        }),
        enabled: options.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

export interface WatchInput {
    projectId: string
    resourceKind: WatchResourceKind
    resourceId: string
}

/**
 * Watch a project or one of its services (idempotent server-side: watching
 * twice returns the existing subscription). A target the caller cannot see
 * answers the typed `watch_not_visible` refusal — the panel shows its
 * sentence and never reports a success that did not happen.
 */
export function useWatch(onWatched?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        activityEndpoints,
        activityInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Watch',
        success: 'Watching',
        mutationFn: (input: WatchInput) => activityEndpoints.watch.call(input),
        onSuccess: enhanced.watch.withInvalidationOnSuccess(() => {
            onWatched?.()
        }),
    })
}

/**
 * Remove a watch by its (resourceKind, resourceId) triple. Already-delivered
 * inbox items stay: unwatching stops future delivery only.
 */
export function useUnwatch(onUnwatched?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        activityEndpoints,
        activityInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Unwatch',
        success: 'Watch removed',
        mutationFn: (input: {
            resourceKind: WatchResourceKind
            resourceId: string
        }) => activityEndpoints.unwatch.call(input),
        onSuccess: enhanced.unwatch.withInvalidationOnSuccess(() => {
            onUnwatched?.()
        }),
    })
}
