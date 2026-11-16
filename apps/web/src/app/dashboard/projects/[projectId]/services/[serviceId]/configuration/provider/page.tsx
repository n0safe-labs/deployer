import { providerSchemaEndpoints } from '@/domains/provider-schema/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider } from '@/routes'

import { DashboardServiceConfigurationProviderView } from './provider-view'

/**
 * Service → Configuration → Provider.
 *
 * The service row plus the provider and builder catalogues are the first paint.
 * All prefetched with the same `queryOptions({ input })` the view's
 * `useService` / `useAllProviders` / `useAllBuilders` use.
 *
 * The per-provider schema, compatible-builders and GitHub-repo reads are NOT
 * prefetched: they are enabled only once the operator starts editing and picks a
 * provider, which is client-only state.
 */

export const instant = false

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: props.params.serviceId } },
                    }),
                    providerSchemaEndpoints.getAllProviders.queryOptions({
                        input: {},
                    }),
                    providerSchemaEndpoints.getAllBuilders.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.$Infer.Props
        ) => <DashboardServiceConfigurationProviderView />
    )
)
