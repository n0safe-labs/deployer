import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjects } from '@/routes'

import {
    PROJECT_SORT_DEFAULT,
    projectListInput,
} from './_utils/project-overview'
import { DashboardProjectsView, ProjectsSkeleton } from './projects-view'

/**
 * Projects list.
 *
 * One read builds the whole first paint: every row carries its server-computed
 * `_count` and `latestDeployment`, so there is no second services or deployments
 * window to prefetch (or to disagree with the row).
 *
 * The prefetch is the unfiltered first page — the exact key the view asks for on
 * a first visit. `q`, `sort` and `page` live in the URL; the view refetches when
 * they move, and the loader does not need to (and cannot) read them here.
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
                        input: projectListInput({
                            q: '',
                            sort: PROJECT_SORT_DEFAULT,
                            page: 1,
                        }),
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboardProjects.$Infer.Props) => (
            <DashboardProjectsView />
        )
    )
)
