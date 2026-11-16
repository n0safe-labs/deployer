import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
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
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardProjectsProjectIdConfiguration.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    projectEndpoints.findById.queryOptions({
                        input: { params: { id: props.params.projectId } },
                    })
                )
            },
        },
        (_props: {
            params: { projectId: string }
            searchParams: Record<string, never>
        }) => <DashboardProjectConfigurationView />
    )
)
