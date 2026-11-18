import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { domainEndpoints } from '@/domains/domain/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdPreviews } from '@/routes'

import { DashboardServicePreviewsView } from './previews-view'

/**
 * Service → Previews.
 *
 * Four caller-scoped reads build the surface: the service, its domain mappings
 * (the preview base), the project's latest deployments (the preview runs and the
 * status of each preview's backing deployment) and the provisioned preview
 * environments. All prefetched with the same `queryOptions({ input })` the
 * view's hooks use.
 *
 * GAP(preview-run): creating/re-running a preview on demand has no contract
 * procedure yet (a sibling agent is adding the preview RUN contract). This
 * screen shows, promotes, and never fabricates a preview that does not exist.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdPreviews.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: serviceId } },
                    }),
                    domainEndpoints.listServiceDomains.queryOptions({
                        input: { params: { serviceId } },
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
                                limit: 50,
                                offset: 0,
                            },
                        },
                    }),
                    deploymentEndpoints.listServicePreviews.queryOptions({
                        input: { params: { serviceId } },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdPreviews.$Infer.Props
        ) => <DashboardServicePreviewsView />
    )
)
