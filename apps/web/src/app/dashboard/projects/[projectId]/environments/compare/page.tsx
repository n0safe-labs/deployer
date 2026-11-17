import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdEnvironmentsCompare } from '@/routes'

import { DashboardEnvironmentCompareView } from './compare-view'

/**
 * Project → Environments → Compare.
 *
 * Three reads answer the whole diff: the environment list (both sides plus the
 * target choices), the service×environment links (membership) and the project's
 * services (names). Same `queryOptions({ input })` the view's hooks use, so the
 * hydrated cache is reused instead of refetched.
 */

export default AuthDashboardProjectsProjectIdEnvironmentsCompare.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    projectEndpoints.listEnvironments.queryOptions({
                        input: { params: { id: projectId }, query: {} },
                    }),
                    projectEndpoints.listServiceEnvironmentLinks.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdEnvironmentsCompare.$Infer.Props
        ) => <DashboardEnvironmentCompareView />
    )
)
