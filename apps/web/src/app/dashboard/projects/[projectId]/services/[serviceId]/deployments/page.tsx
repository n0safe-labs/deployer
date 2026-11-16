import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceIdDeployments } from '@/routes'

import {
    CONTAINER_INPUT,
    DashboardServiceDeploymentsView,
} from './deployments-view'

/**
 * Service → Deployments.
 *
 * The runs table plus its detail pane read the service's runs, the containers on
 * this host, the project's environments (pause badges), the service and project
 * rows (the lane URL fallback) and the ingress snapshot. All prefetched with the
 * same `queryOptions({ input })` the view's hooks use.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdDeployments.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            deploymentEndpoints.list.queryOptions({
                                input: {
                                    query: {
                                        filter: {
                                            serviceId: {
                                                operator: 'eq',
                                                value: serviceId,
                                            },
                                        },
                                        limit: 100,
                                        offset: 0,
                                    },
                                },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            dockerEndpoints.containers.list.queryOptions({
                                input: CONTAINER_INPUT,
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
                    queryClient
                        .query(
                            serviceEndpoints.crud.findById.queryOptions({
                                input: { params: { id: serviceId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.findById.queryOptions({
                                input: { params: { id: projectId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getIngress.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdDeployments.$Infer.Props
        ) => <DashboardServiceDeploymentsView />
    )
)
