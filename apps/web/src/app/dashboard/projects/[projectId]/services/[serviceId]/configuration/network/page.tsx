import { ContentReserve } from '@/components/dashboard/Skeletons'
import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { domainEndpoints } from '@/domains/domain/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork } from '@/routes'

import { DashboardServiceConfigurationNetworkView } from './network-view'

/**
 * Service → Configuration → Network.
 *
 * The resolved network view, the DNS provider accounts, the project domains and
 * this service's domain mappings are the first paint. All are caller-scoped and
 * prefetched with the same `queryOptions({ input })` the view's hooks (and the
 * `ServiceDomainConfig` child) use.
 *
 * The Cloudflare zones read is NOT prefetched: it is enabled only once the
 * operator picks a provider override in the form, which is client-only state.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve shape="form" label="Loading network…" />
            ),
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    serviceEndpoints.network.get.queryOptions({
                        input: { params: { id: serviceId } },
                    }),
                    // The port lives on the service row (Network → Reach), so the
                    // form seeds from the same read the view's `useService()` uses.
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: serviceId } },
                    }),
                    dnsProviderEndpoints.list.queryOptions({
                        input: {},
                    }),
                    domainEndpoints.listProjectDomains.queryOptions({
                        input: { params: { projectId } },
                    }),
                    domainEndpoints.listServiceDomains.queryOptions({
                        input: { params: { serviceId } },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork.$Infer.Props
        ) => <DashboardServiceConfigurationNetworkView />
    )
)
