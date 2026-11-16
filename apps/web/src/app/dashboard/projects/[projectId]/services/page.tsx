import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServices } from '@/routes'

import { DashboardProjectServicesView } from './services-view'

/**
 * Project → Services.
 *
 * The services table is the first paint: the service window, the project's latest
 * deployments (the "Latest deployment" column) and the service×environment links
 * (the graph lanes) are all prefetched with the same `queryOptions({ input })` the
 * view's hooks use.
 *
 * The per-service preview read is NOT prefetched: `useServicePreviews` is enabled
 * only while the delete dialog is open for a chosen service, which is client-only
 * state that does not exist at request time.
 */

export default AuthDashboardProjectsProjectIdServices.Route(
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
                            projectEndpoints.listServiceEnvironmentLinks.queryOptions(
                                {
                                    input: { params: { id: projectId } },
                                }
                            )
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardProjectsProjectIdServices.$Infer.Props) => (
            <DashboardProjectServicesView />
        )
    )
)
