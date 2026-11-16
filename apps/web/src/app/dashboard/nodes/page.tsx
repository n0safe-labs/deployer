import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardNodes } from '@/routes'

import { NodesView } from './nodes-view'

/**
 * Nodes — the registry, allocations, Swarm inventory and local mesh identity are
 * prefetched, so presence can be computed on the first render instead of waiting
 * for the client's queries. The mesh topology stream is SSE, skipped.
 *
 * The registry/allocations are caller-scoped and stay per request.
 */

export default AuthDashboardNodes.Route(
    page<typeof AuthDashboardNodes.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                await Promise.all(
                    [
                        queryClient
                            .query(
                                fleetEndpoints.listServers.queryOptions({
                                    input: {},
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                fleetEndpoints.listAllocations.queryOptions({
                                    input: {
                                        query: { serverNodeId: undefined },
                                    },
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
                                meshEndpoints.getLocalNode.queryOptions({
                                    input: {},
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        NodesView
    )
)
