import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjects } from '@/routes'

import { DashboardProjectsView, ProjectsSkeleton } from './projects-view'

/**
 * Projects list.
 *
 * One read builds the whole first paint: every row carries its server-computed
 * `_count` and `latestDeployment`, so there is no second services or deployments
 * window to prefetch (or to disagree with the row).
 *
 * Authenticated, caller-scoped data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjects.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <ProjectsSkeleton />,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    projectEndpoints.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboardProjects.$Infer.Props) => (
            <DashboardProjectsView />
        )
    )
)
