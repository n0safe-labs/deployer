import { PageFrame } from '@/components/dashboard'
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

export default AuthDashboardNetwork.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Platform"
                    title="Network"
                    description="How the stack is reached and the mesh it runs on. A lane is one way in (local, private, public); the mesh is the private WireGuard network between nodes. No node needs a public IP or an open port unless you choose an edge that opens one."
                />
            ),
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
