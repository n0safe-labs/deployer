import { Suspense } from 'react'

import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardAdminProvidersDnsCloudflareProviderId } from '@/routes'

import { CloudflareAccountView } from './cloudflare-account-view'
import CloudflareDetailLoading from './loading'

/**
 * Cloudflare account detail.
 *
 * The provider list is this page's only read: prefetching it on the server
 * means the account resolves from the hydrated cache on the first paint (same
 * query options, same key as `useDNSProviders()`).
 *
 * The records tab's filter hook reads the URL, which is not available while the
 * route is prerendered; the boundary lets the shell commit behind the same
 * skeleton `loading.tsx` renders.
 */
export const instant = false

export default AuthDashboardAdminProvidersDnsCloudflareProviderId.Route(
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
        (
            _props: typeof AuthDashboardAdminProvidersDnsCloudflareProviderId.$Infer.Props
        ) => (
            <Suspense fallback={<CloudflareDetailLoading />}>
                <CloudflareAccountView />
            </Suspense>
        )
    )
)
