import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardNodesCapacity } from '@/routes'

import { CapacityView } from './capacity-view'

/**
 * Nodes capacity — the fleet, its allocations, the pending admission queue and
 * the local mesh identity are prefetched for the first paint. The mesh stream is
 * SSE, skipped.
 *
 * Capacity and admission reads are operator-scoped; nothing is server-cached.
 */

export default AuthDashboardNodesCapacity.Route(
    page<typeof AuthDashboardNodesCapacity.$Infer.Props>(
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
                                fleetEndpoints.listAdmissionRequests.queryOptions(
                                    { input: { query: { status: 'pending' } } }
                                )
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
        CapacityView
    )
)
