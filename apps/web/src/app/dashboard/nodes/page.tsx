import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardNodes } from '@/routes'

import { NodesSkeleton, NodesView } from './nodes-view'

/**
 * Nodes — the registry and the allocations are prefetched, so the fleet's
 * presence and capacity can be computed on the first render. The Swarm
 * inventory and the mesh topology are side reads started on the client: the
 * tab that needs them (Membership) owns its own loading state, and the fleet
 * table must not block on an engine read to paint a registry row.
 *
 * The registry/allocations are caller-scoped and stay per request.
 */

export const metadata = pageMetadata(
    'Nodes',
    'Node fleet, cluster membership and capacity for every machine in the mesh'
)

export default AuthDashboardNodes.Route(
    page<typeof AuthDashboardNodes.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            // Streamed: the shell renders now, the registry's promise is serialized
            // into the stream, and `NodesView` suspends on it. No blocking route and
            // no second request.
            fallback: <NodesSkeleton />,
            loader: ({ queryClient }) => {
                // Started, not awaited: `page()` dehydrates the pending queries.
                void prefetchAll(queryClient, [
                    fleetEndpoints.listServers.queryOptions({ input: {} }),
                    fleetEndpoints.listAllocations.queryOptions({
                        input: { query: { serverNodeId: undefined } },
                    }),
                ])
            },
        },
        () => <NodesView />
    )
)
