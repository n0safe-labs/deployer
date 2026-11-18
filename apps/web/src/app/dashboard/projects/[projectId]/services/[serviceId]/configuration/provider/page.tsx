import { providerSchemaEndpoints } from '@/domains/provider-schema/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { hydrateCached } from '@/lib/server/cache'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { allBuilders, allProviders } from '@/lib/server/reads/provider-schema'
import { cookieHeader } from '@/lib/server/reads/session'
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

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The two catalogues are SHARED data: cached across requests with
                // `cacheLife('hours')` and hydrated per request. The service row is
                // caller-scoped and stays a plain prefetch.
                const cookie = await cookieHeader()
                const providers =
                    providerSchemaEndpoints.getAllProviders.queryOptions({
                        input: {},
                    })
                const builders =
                    providerSchemaEndpoints.getAllBuilders.queryOptions({
                        input: {},
                    })

                await Promise.all([
                    prefetch(
                        queryClient,
                        serviceEndpoints.crud.findById.queryOptions({
                            input: { params: { id: props.params.serviceId } },
                        })
                    ),
                    hydrateCached(queryClient, providers.queryKey, () =>
                        allProviders(cookie)
                    ),
                    hydrateCached(queryClient, builders.queryKey, () =>
                        allBuilders(cookie)
                    ),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.$Infer.Props
        ) => <DashboardServiceConfigurationProviderView />
    )
)
