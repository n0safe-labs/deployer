import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardNetwork } from '@/routes'

import { NetworkOverviewView } from './network-view'

/**
 * Network overview.
 *
 * The ingress read is the surface's first paint: prefetching it on the server
 * means the operator sees the real lanes instead of a skeleton, and the client's
 * `useIngress()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardNetwork.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                await prefetch(
                    queryClient,
                    reachabilityEndpoints.getIngress.queryOptions({ input: {} })
                )
            },
        },
        (_props: typeof AuthDashboardNetwork.$Infer.Props) => (
            <NetworkOverviewView />
        )
    )
)
