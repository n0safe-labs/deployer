import { PageFrame } from '@/components/dashboard'
import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardNetworkDns } from '@/routes'

import { NetworkDnsView } from './dns-view'

/**
 * Network DNS — one owner for the records the lanes need and the accounts that
 * can write them.
 *
 * Two reads are prefetched with the same inputs the client hooks use: the
 * ingress snapshot (lane records, edge state) and the DNS provider list (the
 * account roster). A failed prefetch is removed from the cache so the client
 * retries it and the page shows one region error instead of a blank screen.
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */
export default AuthDashboardNetworkDns.Route(
    page<typeof AuthDashboardNetworkDns.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Network"
                    title="DNS"
                    description="The records the lanes need, and the provider accounts that can write them. Zone records are edited here; a record no account can write is listed as manual, with exactly what to create."
                    shape="table"
                    rows={6}
                />
            ),
            loader: async ({ queryClient }) => {
                await prefetchAll(queryClient, [
                    reachabilityEndpoints.getIngress.queryOptions({
                        input: {},
                    }),
                    dnsProviderEndpoints.list.queryOptions({ input: {} }),
                ])
            },
        },
        () => <NetworkDnsView />
    )
)
