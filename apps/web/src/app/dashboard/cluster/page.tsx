import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardCluster } from '@/routes'

import { ClusterView } from './cluster-view'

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
            loader: async ({ queryClient }) => {
                await Promise.all(
                    [
                        queryClient
                            .query(
                                clusterEndpoints.getSnapshot.queryOptions({
                                    input: {},
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                clusterEndpoints.listNodes.queryOptions({
                                    input: { includeDown: true },
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                clusterEndpoints.getMaster.queryOptions({
                                    input: {},
                                })
                            )
                            .catch(() => undefined),
                        // Rendered by FleetWorkloadsPanel on the same page.
                        queryClient
                            .query(
                                clusterEndpoints.services.list.queryOptions({
                                    input: {},
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                clusterEndpoints.tasks.list.queryOptions({
                                    input: {
                                        query: {
                                            serviceId: undefined,
                                            nodeId: undefined,
                                        },
                                    },
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        ClusterView
    )
)
