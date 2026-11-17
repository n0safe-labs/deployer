import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDockerStorage } from '@/routes'

import { DockerStorageView } from './storage-view'

/**
 * Docker storage — networks and volumes behind one route, `?kind=` picks the
 * list. Both lists are prefetched with the inputs their hooks use, so switching
 * kind repaints from the hydrated cache instead of showing a skeleton.
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardDockerStorage.Route(
    page<typeof AuthDashboardDockerStorage.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each view shows its own error state.
                await prefetchAll(queryClient, [
                    dockerEndpoints.networks.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    dockerEndpoints.volumes.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        () => <DockerStorageView />
    )
)
