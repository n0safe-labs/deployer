import { ContentReserve } from '@/components/dashboard/Skeletons'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral } from '@/routes'

import { DashboardServiceConfigurationGeneralView } from './general-view'

/**
 * Service → General.
 *
 * The service read is the surface's first paint: prefetching it on the server
 * means the form seeds from real data instead of a skeleton, and the client's
 * `useService()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve shape="form" label="Loading service…" />
            ),
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: props.params.serviceId } },
                    })
                )
            },
        },
        (_props: {
            params: { projectId: string; serviceId: string }
            searchParams: Record<string, never>
        }) => <DashboardServiceConfigurationGeneralView />
    )
)
