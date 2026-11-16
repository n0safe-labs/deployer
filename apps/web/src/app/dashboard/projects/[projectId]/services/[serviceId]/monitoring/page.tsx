import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceIdMonitoring } from '@/routes'

import { DashboardServiceMonitoringView } from './monitoring-view'

const CONTAINER_INPUT = {
    query: { limit: 300, offset: 0, filter: {} },
} as const

/**
 * Service → Monitoring.
 *
 * Health is read from five caller-scoped queries: the project, the service, its
 * declared dependencies, the containers on this host and the project's
 * environments. All prefetched with the same `queryOptions({ input })` the view's
 * hooks use.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdMonitoring.Route(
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
                            projectEndpoints.findById.queryOptions({
                                input: { params: { id: projectId } },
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
                            serviceEndpoints.dependencies.list.queryOptions({
                                input: { params: { id: serviceId } },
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
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdMonitoring.$Infer.Props
        ) => <DashboardServiceMonitoringView />
    )
)
