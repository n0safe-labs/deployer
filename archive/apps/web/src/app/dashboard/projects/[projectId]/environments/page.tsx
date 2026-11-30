import { ContentReserve } from '@/components/dashboard/Skeletons'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdEnvironments } from '@/routes'

import { DashboardProjectEnvironmentsView } from './environments-view'

/**
 * Project → Environments.
 *
 * The ledger is the environment list, its derived status rows, the
 * service×environment links and the project's own services (never a global
 * 100-row window). The last-deploy column reads the project's recent runs.
 *
 * Under `cacheComponents` the page is dynamic by default, so the loader runs per
 * request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjectsProjectIdEnvironments.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="table"
                    count={6}
                    label="Loading environments…"
                />
            ),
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
                        input: {
                            query: {
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: projectId,
                                    },
                                },
                                limit: 100,
                                offset: 0,
                            },
                        },
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: {
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: projectId,
                                    },
                                },
                                limit: 20,
                                offset: 0,
                            },
                        },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdEnvironments.$Infer.Props
        ) => <DashboardProjectEnvironmentsView />
    )
)
