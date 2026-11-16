import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdConfiguration } from '@/routes'

import { DashboardProjectConfigurationView } from './configuration-view'

/**
 * Project settings.
 *
 * The project read is the surface's first paint: prefetching it on the server
 * means the operator sees the real settings instead of a skeleton, and the
 * client's `useProject()` repaints from the hydrated cache (same query options,
 * same key).
 *
 * Authenticated, per-user data: the response must not be cached by the browser
 * or an intermediary, so the route is dynamic and only the CLIENT cache is
 * fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardProjectsProjectIdConfiguration.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
                        projectEndpoints.findById.queryOptions({
                            input: { params: { id: props.params.projectId } },
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: {
            params: { projectId: string }
            searchParams: Record<string, never>
        }) => <DashboardProjectConfigurationView />
    )
)
