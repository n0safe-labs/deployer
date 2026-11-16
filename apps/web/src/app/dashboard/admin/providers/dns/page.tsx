import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardAdminProvidersDns } from '@/routes'

import { DnsIntegrationsView } from './dns-view'

/**
 * DNS integrations.
 *
 * The provider list is this page's first paint: prefetching it on the server
 * means the operator sees the real accounts instead of a skeleton, and the
 * client's `useDNSProviders()` repaints from the hydrated cache (same query
 * options, same key).
 */
export const instant = false

export default AuthDashboardAdminProvidersDns.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    dnsProviderEndpoints.list.queryOptions({ input: {} })
                )
            },
        },
        (_props: typeof AuthDashboardAdminProvidersDns.$Infer.Props) => (
            <DnsIntegrationsView />
        )
    )
)
