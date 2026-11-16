import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationPreview } from '@/routes'

import { DashboardServiceConfigurationPreviewView } from './preview-view'

/**
 * Service → Preview configuration.
 *
 * The service read is the surface's first paint: prefetching it on the server
 * means the form seeds from real data instead of a skeleton, and the client's
 * `useService()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-user data: the response must not be cached by the browser
 * or an intermediary, so the route is dynamic and only the CLIENT cache is
 * fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationPreview.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
                        serviceEndpoints.crud.findById.queryOptions({
                            input: { params: { id: props.params.serviceId } },
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: {
            params: { projectId: string; serviceId: string }
            searchParams: Record<string, never>
        }) => <DashboardServiceConfigurationPreviewView />
    )
)
