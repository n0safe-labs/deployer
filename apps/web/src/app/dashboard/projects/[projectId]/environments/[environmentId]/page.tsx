import { ContentReserve } from '@/components/dashboard/Skeletons'
import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId } from '@/routes'

import { DashboardProjectEnvironmentView } from './environment-view'

/**
 * Project → one environment: the editor.
 *
 * Two reads are the first paint — the environment and the project name that
 * scopes the page. The sections below read their own layers (services, links,
 * variables, recent runs) so a failed prefetch never blanks the header.
 */

export default AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="detail"
                    count={2}
                    label="Loading environment…"
                />
            ),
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
            _props: typeof AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.$Infer.Props
        ) => <DashboardProjectEnvironmentView />
    )
)
