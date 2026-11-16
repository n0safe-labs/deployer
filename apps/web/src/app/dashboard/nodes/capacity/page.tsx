import { Suspense } from 'react'

import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardNodesCapacity } from '@/routes'

import { CapacitySkeleton, CapacityView } from './capacity-view'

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
            // Streamed: the view suspends on the fleet registry; allocations and
            // the admission queue fill in behind it.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    fleetEndpoints.listServers.queryOptions({
                        input: {},
                    }),
                    fleetEndpoints.listAllocations.queryOptions({
                        input: {
                            query: { serverNodeId: undefined },
                        },
                    }),
                    fleetEndpoints.listAdmissionRequests.queryOptions({
                        input: { query: { status: 'pending' } },
                    }),
                    meshEndpoints.getLocalNode.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        () => (
            <Suspense fallback={<CapacitySkeleton />}>
                <CapacityView />
            </Suspense>
        )
    )
)
