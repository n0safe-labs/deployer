import { ContentReserve } from '@/components/dashboard/Skeletons'
import { providerSchemaEndpoints } from '@/domains/provider-schema/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { hydrateCached } from '@/lib/server/cache'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { allProviders } from '@/lib/server/reads/provider-schema'
import { cookieHeader } from '@/lib/server/reads/session'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider } from '@/routes'

import { DashboardServiceConfigurationProviderView } from './provider-view'

/**
 * Service → Configuration → Build.
 *
 * The service row plus the provider catalogue are the first paint. All
 * prefetched with the same `queryOptions({ input })` the view's `useService` /
 * `useAllProviders` use.
 *
 * The per-provider schema and GitHub-repo reads are NOT prefetched: the schema
 * depends on the stored `providerId`, the repos on the editor being mounted.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="form"
                    label="Loading build configuration…"
                />
            ),
            loader: async ({ queryClient, props }) => {
                // The catalogue is SHARED data: cached across requests with
                // `cacheLife('hours')` and hydrated per request. The service row is
                // caller-scoped and stays a plain prefetch.
                const cookie = await cookieHeader()
                const providers = providerSchemaEndpoints.getAllProviders.queryOptions(
                    { input: {} }
                )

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
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider.$Infer.Props
        ) => <DashboardServiceConfigurationProviderView />
    )
)
