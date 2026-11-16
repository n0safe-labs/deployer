import { Suspense } from 'react'

import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardNodes } from '@/routes'

import { NodesSkeleton, NodesView } from './nodes-view'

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
            // Streamed: the shell renders now, the registry's promise is serialized
            // into the stream, and `NodesView` suspends on it. No blocking route and
            // no second request.
            stream: true,
            loader: ({ queryClient }) => {
                // Started, not awaited: `page()` dehydrates the pending queries.
                void prefetchAll(queryClient, [
                    fleetEndpoints.listServers.queryOptions({
                        input: {},
                    }),
                    fleetEndpoints.listAllocations.queryOptions({
                        input: {
                            query: { serverNodeId: undefined },
                        },
                    }),
                    clusterEndpoints.listNodes.queryOptions({
                        input: { includeDown: true },
                    }),
                    meshEndpoints.getLocalNode.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        () => (
            <Suspense fallback={<NodesSkeleton />}>
                <NodesView />
            </Suspense>
        )
    )
)
