import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceId } from '@/routes'

import { DashboardServiceOverviewView } from './service-overview-view'

/**
 * Service overview.
 *
 * The status band and the recent-runs card read six caller-scoped queries; all
 * are prefetched with the same `queryOptions({ input })` the view's hooks use.
 * A sub-service also reads its parent's row for the banner: that second wave runs
 * only once the service read tells us there is a parent.
 *
 * Under `cacheComponents` the page is dynamic by default, so the loader runs per
 * request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjectsProjectIdServicesServiceId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                const [service] = await Promise.all([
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
                            projectEndpoints.listServiceEnvironmentLinks.queryOptions(
                                {
                                    input: { params: { id: projectId } },
                                }
                            )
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
                            reachabilityEndpoints.getIngress.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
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
                                        limit: 20,
                                        offset: 0,
                                    },
                                },
                            })
                        )
                        .catch(() => undefined),
                ])

                const parentId = service?.parentId
                if (parentId) {
                    await queryClient
                        .query(
                            serviceEndpoints.crud.findById.queryOptions({
                                input: { params: { id: parentId } },
                            })
                        )
                        .catch(() => undefined)
                }
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceId.$Infer.Props
        ) => <DashboardServiceOverviewView />
    )
)
