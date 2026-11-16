import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardNetworkDns } from '@/routes'

import { NetworkDnsView } from './dns-view'

/**
 * Network DNS.
 *
 * The ingress snapshot is this page's only read: prefetching it on the server
 * means the operator sees the real records instead of a skeleton, and the
 * client's `useIngress()` repaints from the hydrated cache (same query options,
 * same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardNetworkDns.Route(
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
        (_props: typeof AuthDashboardNetworkDns.$Infer.Props) => (
            <NetworkDnsView />
        )
    )
)
