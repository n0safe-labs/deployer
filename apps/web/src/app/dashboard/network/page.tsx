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
                    template="detail"
                    shape="detail"
                    rows={2}
                    eyebrow="Network"
                    title="Lanes"
                    description="Every way into the stack: one always-on loopback lane, one opt-in mesh lane, and one optional public edge that no node opens a port for."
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
