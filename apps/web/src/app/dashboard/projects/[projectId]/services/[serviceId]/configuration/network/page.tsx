import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { domainEndpoints } from '@/domains/domain/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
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
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            serviceEndpoints.network.get.queryOptions({
                                input: { params: { id: serviceId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            dnsProviderEndpoints.list.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            domainEndpoints.listProjectDomains.queryOptions({
                                input: { params: { projectId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            domainEndpoints.listServiceDomains.queryOptions({
                                input: { params: { serviceId } },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork.$Infer.Props
        ) => <DashboardServiceConfigurationNetworkView />
    )
)
