import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerLogs } from '@/routes'

import { DockerPageSkeleton } from '../_components/docker-loading-states'

import { DockerLogsView } from './logs-view'

/**
 * Container logs.
 *
 * The container list is the page's only blocking read: prefetching it on the
 * server means the operator picks a container instead of watching a skeleton, and
 * the client's `useDockerContainerList()` repaints from the hydrated cache (same
 * query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardDockerLogs.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            // Streamed: the shell (section header, tabs) paints now; the picker's
            // container list fills in behind one reserved body block.
            fallback: (
                <DockerPageSkeleton
                    label="Loading containers to stream…"
                    columns={2}
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    dockerEndpoints.containers.list.queryOptions({
                        // Same input as `useDockerContainerList` in the view (the
                        // hook normalises the list query); a different key would
                        // hydrate nothing and fetch twice.
                        input: {
                            query: { limit: 100, offset: 0, filter: {} },
                        },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardDockerLogs.$Infer.Props) => (
            <DockerLogsView />
        )
    )
)
