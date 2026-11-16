import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId } from '@/routes'

import { DashboardProjectEnvironmentView } from './environment-view'

/**
 * Project → Configuration → one environment.
 *
 * The environment read and the project name are the first paint. Both are
 * caller-scoped and prefetched with the same `queryOptions({ input })` the view's
 * `useProjectEnvironment` / `useProject` use.
 */

export default AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, environmentId } = props.params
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
                            projectEndpoints.getEnvironment.queryOptions({
                                input: {
                                    params: { id: projectId, environmentId },
                                },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.$Infer.Props
        ) => <DashboardProjectEnvironmentView />
    )
)
