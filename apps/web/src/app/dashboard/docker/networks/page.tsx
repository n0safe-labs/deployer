import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardDockerNetworks } from '@/routes'

import { DockerNetworksView } from './networks-view'

/**
 * Docker networks.
 *
 * The network list is the page's only blocking read: prefetching it on the server
 * means the operator sees the real networks instead of a skeleton, and the
 * client's `useDockerNetworkList()` repaints from the hydrated cache (same query
 * options, same key).
 *
 * Authenticated, per-node data: the response must not be cached by the browser or
 * an intermediary, so the route is dynamic and only the CLIENT cache is fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardDockerNetworks.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
                        dockerEndpoints.networks.list.queryOptions({
                            // Same input as `useDockerNetworkList` in the view; a
                            // different key would hydrate nothing and fetch twice.
                            input: { query: { limit: 100, offset: 0 } },
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: typeof AuthDashboardDockerNetworks.$Infer.Props) => (
            <DockerNetworksView />
        )
    )
)
