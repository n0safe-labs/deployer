import { PageFrame } from '@/components/dashboard'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardNetworkCertificates } from '@/routes'

import { CertificatesView } from './certificates-view'

/**
 * Certificates — the inventory the daily TLS probe writes (NET-032). Rows are
 * only ever what a real handshake returned; a host with no readable certificate
 * is listed as `missing`, never hidden.
 */
export default AuthDashboardNetworkCertificates.Route(
    page<typeof AuthDashboardNetworkCertificates.$Infer.Props>(
        {
            cache: { staleTime: 30_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Network"
                    title="Certificates"
                    description="TLS certificates of verified domains: issuer, expiry and the last probe error."
                />
            ),
            loader: async ({ queryClient }) => {
                await prefetchAll(queryClient, [
                    reachabilityEndpoints.listCertificates.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        () => <CertificatesView />
    )
)
