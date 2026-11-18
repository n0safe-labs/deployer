import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceId } from '@/routes'

import { ServiceDetailContentSkeleton } from './_components/service-detail-skeleton'
import { DashboardServiceOverviewView } from './service-overview-view'

/**
 * Service overview.
 *
 * The masthead (layout) and this view share three reads — the service, this
 * service's newest runs and this service's replicas — so each is prefetched
 * once with the same input its hook uses. Replicas are scoped by `serviceId` on
 * the server: the view never filters a global container window.
 *
 * The fallback is body-only: the layout paints the real masthead, so a header
 * here would be a second one.
 */

export default AuthDashboardProjectsProjectIdServicesServiceId.Route(
    page(
        {
            fallback: <ServiceDetailContentSkeleton />,
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: serviceId } },
                    }),
                    projectEndpoints.findById.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    projectEndpoints.listServiceEnvironmentLinks.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    serviceEndpoints.dependencies.list.queryOptions({
                        input: { params: { id: serviceId } },
                    }),
                    reachabilityEndpoints.getIngress.queryOptions({
                        input: {},
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: {
                                filter: {
                                    serviceId: {
                                        operator: 'eq',
                                        value: serviceId,
                                    },
                                },
                                limit: 20,
                                offset: 0,
                            },
                        },
                    }),
                    dockerEndpoints.containers.list.queryOptions({
                        input: {
                            query: {
                                limit: 100,
                                offset: 0,
                                filter: {
                                    serviceId: {
                                        operator: 'eq',
                                        value: serviceId,
                                    },
                                },
                            },
                        },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceId.$Infer.Props
        ) => <DashboardServiceOverviewView />
    )
)
