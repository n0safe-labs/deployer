import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'

import { DashboardServiceLogsView } from './logs-view'
import {
    serviceContainersInput,
    serviceDeploymentsInput,
} from './_utils/log-queries'

/**
 * Service → Logs.
 *
 * `Output` is the process/deploy output and needs only this service's
 * deployment history plus its containers, so those two reads are prefetched.
 * The container log stream and the deployment stream are SSE observables, not
 * request-time reads, and stay in the client.
 */

export default AuthDashboardProjectsProjectIdServicesServiceIdLogs.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const { projectId, serviceId } = props.params
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchAll(queryClient, [
                    deploymentEndpoints.list.queryOptions({
                        input: serviceDeploymentsInput(serviceId),
                    }),
                    dockerEndpoints.containers.list.queryOptions({
                        input: serviceContainersInput(projectId, serviceId),
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdServicesServiceIdLogs.$Infer.Props
        ) => <DashboardServiceLogsView />
    )
)
