import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId } from '@/routes'

import { DashboardProjectEnvironmentView } from './environment-view'

/**
 * Project → Configuration → one environment.
 *
 * The environment read and the project name are the first paint. Both are
 * caller-scoped and prefetched with the same `queryOptions({ input })` the view's
 * `useProjectEnvironment` / `useProject` use.
 */

export const instant = false

export default AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, environmentId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    projectEndpoints.findById.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    projectEndpoints.getEnvironment.queryOptions({
                        input: {
                            params: { id: projectId, environmentId },
                        },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.$Infer.Props
        ) => <DashboardProjectEnvironmentView />
    )
)
