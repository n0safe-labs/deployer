import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'

import { DashboardServiceLogsView, LIST_INPUT } from './logs-view'

/**
 * Service → Activity (logs).
 *
 * The event list is derived from two reads: the deployment history and the Docker
 * containers of this host. Both are prefetched with the same inputs the view's
 * `useDockerDeploymentList` / `useDockerContainerList` use (the container hook
 * always fills `filter`, hence the empty object).
 *
 * The mesh event stream is NOT prefetched: it is an SSE observable store, not a
 * request-time read.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdLogs.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            deploymentEndpoints.list.queryOptions({
                                input: LIST_INPUT,
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            dockerEndpoints.containers.list.queryOptions({
                                input: {
                                    query: { ...LIST_INPUT.query, filter: {} },
                                },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdLogs.$Infer.Props
        ) => <DashboardServiceLogsView />
    )
)
