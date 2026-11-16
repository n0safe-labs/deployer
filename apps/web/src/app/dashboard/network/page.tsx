import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardNetwork } from '@/routes'

import { NetworkOverviewView } from './network-view'

/**
 * Network overview.
 *
 * The ingress read is the surface's first paint: prefetching it on the server
 * means the operator sees the real lanes instead of a skeleton, and the client's
 * `useIngress()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: the response must not be cached by the browser or
 * an intermediary, so the route is dynamic and only the CLIENT cache is fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardNetwork.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
                        reachabilityEndpoints.getIngress.queryOptions({
                            input: {},
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: {
            params: Record<string, never>
            searchParams: Record<string, never>
        }) => <NetworkOverviewView />
    )
)
