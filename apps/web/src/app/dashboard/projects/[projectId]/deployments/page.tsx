import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdDeployments } from '@/routes'

import { ProjectDeploymentsView } from './deployments-view'

/**
 * Project → Deployments.
 *
 * The runs table is the first paint: it is prefetched together with the project,
 * the top-level services (the trigger selector and the service filter) and the
 * project's environments (pause badges). Same `queryOptions({ input })` as the
 * view's hooks.
 *
 * `useProjectDetail` also issues one dependency read per service; those feed the
 * graph on the Dependencies tab, not this page, so they are left to the client.
 */

export default AuthDashboardProjectsProjectIdDeployments.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            projectEndpoints.findById.queryOptions({
                                input: { params: { id: projectId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            serviceEndpoints.crud.list.queryOptions({
                                input: { query: { limit: 100, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            deploymentEndpoints.list.queryOptions({
                                input: {
                                    query: {
                                        filter: {
                                            projectId: {
                                                operator: 'eq',
                                                value: projectId,
                                            },
                                        },
                                        limit: 50,
                                        offset: 0,
                                    },
                                },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.listEnvironments.queryOptions({
                                input: { params: { id: projectId }, query: {} },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardProjectsProjectIdDeployments.$Infer.Props) => (
            <ProjectDeploymentsView />
        )
    )
)
