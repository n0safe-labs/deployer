import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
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
 * Authenticated, per-node data: the response must not be cached by the browser or
 * an intermediary, so the route is dynamic and only the CLIENT cache is fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardDockerActivity.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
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
                    .catch(() => undefined)
            },
        },
        (_props: typeof AuthDashboardDockerActivity.$Infer.Props) => (
            <DockerActivityView />
        )
    )
)
