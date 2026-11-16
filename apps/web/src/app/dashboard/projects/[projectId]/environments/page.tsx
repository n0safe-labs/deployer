import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdEnvironments } from '@/routes'

import { DashboardProjectEnvironmentsView } from './environments-view'

/**
 * Project → Environments.
 *
 * Five caller-scoped reads build the surface: the environment list, their statuses,
 * the service×environment links (the matrix), the project's services and the
 * variable templates. All prefetched with the same `queryOptions({ input })` the
 * view's hooks use.
 *
 * Under `cacheComponents` the page is dynamic by default, so the loader runs per
 * request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardProjectsProjectIdEnvironments.Route(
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
                    projectEndpoints.getAllEnvironmentStatuses.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    projectEndpoints.listServiceEnvironmentLinks.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    projectEndpoints.listVariableTemplates.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdEnvironments.$Infer.Props
        ) => <DashboardProjectEnvironmentsView />
    )
)
