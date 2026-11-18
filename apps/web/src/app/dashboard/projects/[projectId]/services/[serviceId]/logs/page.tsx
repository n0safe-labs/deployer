import { ContentReserve } from '@/components/dashboard/Skeletons'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'

import { DashboardServiceLogsView, LIST_INPUT } from './logs-view'

/**
 * Service → Logs.
 *
 * `Output` is the process/deploy output and needs only the deployment history
 * plus this host's Docker containers, so those two reads are prefetched. The
 * container log stream and the deployment stream are SSE observables, not
 * request-time reads, and stay in the client.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdLogs.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="detail"
                    count={1}
                    label="Loading service logs…"
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    deploymentEndpoints.list.queryOptions({
                        input: LIST_INPUT,
                    }),
                    dockerEndpoints.containers.list.queryOptions({
                        input: {
                            query: { ...LIST_INPUT.query, filter: {} },
                        },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdLogs.$Infer.Props
        ) => <DashboardServiceLogsView />
    )
)
