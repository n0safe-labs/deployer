import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardDeployments } from '@/routes'

import { DeploymentsView } from './deployments-view'

/**
 * Deployments — the run list and the service names its rows read are prefetched.
 * The initial node scope is client state that starts as `null` (mesh-wide), so
 * the prefetched input is the mesh-wide window; picking a node changes the key
 * and the client fetches that scope itself.
 *
 * Deployment runs are caller-scoped: per request, never server-cached.
 */

const WINDOW = 100

export default AuthDashboardDeployments.Route(
    page<typeof AuthDashboardDeployments.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                await Promise.all(
                    [
                        queryClient
                            .query(
                                deploymentEndpoints.list.queryOptions({
                                    input: {
                                        query: { limit: WINDOW, offset: 0 },
                                    },
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                serviceEndpoints.crud.list.queryOptions({
                                    input: { query: { limit: 100, offset: 0 } },
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        DeploymentsView
    )
)
