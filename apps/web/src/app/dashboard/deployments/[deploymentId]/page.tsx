import type { Deployment } from '@deployer/contracts-entities'

import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch, prefetchAndGet } from '@/lib/server/query'

import { AuthDashboardDeploymentsDeploymentId } from '@/routes'
import { RunSkeleton, RunView } from './run-view'

/**
 * One run — the record itself, its service name, and (once the client mounts)
 * its logs, previous success and rollback history.
 *
 * The run and its service are the only blocking reads (detail budget is two):
 * the log history and the predecessor depend on ids the run returns, so they
 * mount on the client. Runs are caller-scoped: per request, never server-cached.
 */
export default AuthDashboardDeploymentsDeploymentId.Route(
    page<typeof AuthDashboardDeploymentsDeploymentId.$Infer.Props>(
        {
            cache: { staleTime: 5_000, gcTime: 5 * 60_000 },
            fallback: <RunSkeleton />,
            loader: async ({ queryClient, props }) => {
                const run = await prefetchAndGet<Deployment | null>(
                    queryClient,
                    deploymentEndpoints.findById.queryOptions({
                        input: { params: { id: props.params.deploymentId } },
                    })
                )
                if (run === null || run === undefined) return
                await prefetch(
                    queryClient,
                    serviceEndpoints.crud.findById.queryOptions({
                        input: { params: { id: run.serviceId } },
                    })
                )
            },
        },
        () => <RunView />
    )
)
