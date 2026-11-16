import { Suspense } from 'react'

import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjects } from '@/routes'

import {
    DEPLOYMENT_WINDOW,
    DashboardProjectsView,
    ProjectsSkeleton,
} from './projects-view'

/**
 * Projects list.
 *
 * Three reads build the first paint: the projects themselves, and the service and
 * deployment windows that fill the per-row columns. All three are prefetched with
 * the same `queryOptions({ input })` the view's hooks use, so the client reads them
 * from the hydrated cache instead of fetching on mount.
 *
 * Authenticated, caller-scoped data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjects.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            // Streamed: the view suspends on the project list; services and
            // deployments fill the per-row columns behind it.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    projectEndpoints.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: {
                                limit: DEPLOYMENT_WINDOW,
                                offset: 0,
                            },
                        },
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboardProjects.$Infer.Props) => (
            <Suspense fallback={<ProjectsSkeleton />}>
                <DashboardProjectsView />
            </Suspense>
        )
    )
)
