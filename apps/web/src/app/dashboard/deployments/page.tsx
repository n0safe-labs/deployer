import { Suspense } from 'react'

import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDeployments } from '@/routes'

import { DeploymentsSkeleton, DeploymentsView } from './deployments-view'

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
            // Streamed: the page suspends on the run window; service names arrive
            // behind it.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: { limit: WINDOW, offset: 0 },
                        },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        () => (
            <Suspense fallback={<DeploymentsSkeleton />}>
                <DeploymentsView />
            </Suspense>
        )
    )
)
