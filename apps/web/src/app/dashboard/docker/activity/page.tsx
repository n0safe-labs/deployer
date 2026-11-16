import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerActivity } from '@/routes'

import { DockerActivityView } from './activity-view'

/**
 * Docker activity.
 *
 * The persisted history is the page's only blocking read (live events merge in over
 * the stream afterwards): prefetching it on the server means the operator sees the
 * event list instead of a skeleton, and `useActivityFeed()` repaints from the
 * hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardDockerActivity.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    dockerEndpoints.runtime.activity.list.queryOptions({
                        // Same input as `useActivityFeed`'s history read in the
                        // view; a different key would hydrate nothing and fetch
                        // twice.
                        input: {
                            query: {
                                limit: 300,
                                offset: 0,
                                sortBy: 'occurredAt',
                                sortDirection: 'desc',
                            },
                        },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardDockerActivity.$Infer.Props) => (
            <DockerActivityView />
        )
    )
)
