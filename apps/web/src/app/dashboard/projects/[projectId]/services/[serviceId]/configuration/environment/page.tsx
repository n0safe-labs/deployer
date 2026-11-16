import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment } from '@/routes'

import { DashboardServiceConfigurationEnvironmentView } from './environment-view'

/**
 * Service → Configuration → Environment.
 *
 * The form seeds from the service row; its environment cards and template picker
 * read the project's environments, the service×environment links and the variable
 * templates. All prefetched with the same `queryOptions({ input })` the view's
 * hooks use.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment.Route(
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
                            serviceEndpoints.crud.findById.queryOptions({
                                input: { params: { id: serviceId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.listVariableTemplates.queryOptions(
                                {
                                    input: { params: { id: projectId } },
                                }
                            )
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
                            projectEndpoints.listEnvironments.queryOptions({
                                input: { params: { id: projectId }, query: {} },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment.$Infer.Props
        ) => <DashboardServiceConfigurationEnvironmentView />
    )
)
