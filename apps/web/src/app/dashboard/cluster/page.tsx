import { Suspense } from 'react'

import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardCluster } from '@/routes'

import { ClusterSkeleton, ClusterView } from './cluster-view'

/**
 * Cluster — the snapshot, fleet inventory, elected master and workload reads
 * are prefetched for the first paint. Their SSE siblings are separate live
 * queries and are not prefetched.
 *
 * Swarm state is node/permission scoped, so the loader runs per request and
 * nothing is server-cached.
 */

export default AuthDashboardCluster.Route(
    page<typeof AuthDashboardCluster.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            // Streamed: the view suspends on the snapshot; the inventory and
            // master fill in behind it.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    clusterEndpoints.getSnapshot.queryOptions({
                        input: {},
                    }),
                    clusterEndpoints.listNodes.queryOptions({
                        input: { includeDown: true },
                    }),
                    clusterEndpoints.getMaster.queryOptions({
                        input: {},
                    }),
                    // Rendered by FleetWorkloadsPanel on the same page.
                    clusterEndpoints.services.list.queryOptions({
                        input: {},
                    }),
                    clusterEndpoints.tasks.list.queryOptions({
                        input: {
                            query: {
                                serviceId: undefined,
                                nodeId: undefined,
                            },
                        },
                    }),
                ])
            },
        },
        () => (
            <Suspense fallback={<ClusterSkeleton />}>
                <ClusterView />
            </Suspense>
        )
    )
)
