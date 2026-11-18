import { PageFrame } from '@/components/dashboard'
import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch, prefetchAll, prefetchAndGet } from '@/lib/server/query'
import { AuthDashboardNodesNodeId } from '@/routes'

import { NodeDetailView } from './node-detail-view'

/**
 * Node workspace — one node's facts, its allocations and the Swarm inventory it
 * belongs to are prefetched from the route param, plus the node-scoped run
 * count (`limit: 1` — only `meta.total` is read, the rows are not).
 *
 * The fleet read asks for the widest page the contract allows because the
 * registry has no `get(id)` operation: the detail route finds its node in the
 * list, and a 20-row default would make node 21 unopenable.
 * ponytail: 100-node ceiling; add `nodes.getServer(nodeId)` when a fleet exceeds it.
 *
 * The local-only config read stays conditional, matching the view's `enabled`.
 */
export default AuthDashboardNodesNodeId.Route(
    page<typeof AuthDashboardNodesNodeId.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    template="detail"
                    eyebrow="Node"
                    title="Node"
                    shape="detail"
                    rows={2}
                />
            ),
            loader: async ({ queryClient, props }) => {
                const nodeId = props.params.nodeId

                const localNode = await prefetchAndGet<{ nodeId?: string }>(
                    queryClient,
                    meshEndpoints.getLocalNode.queryOptions({
                        input: {},
                    })
                )

                await prefetchAll(queryClient, [
                    fleetEndpoints.listServers.queryOptions({
                        input: { limit: 100 },
                    }),
                    fleetEndpoints.listAllocations.queryOptions({
                        input: { query: { serverNodeId: nodeId } },
                    }),
                    clusterEndpoints.listNodes.queryOptions({
                        input: { includeDown: true },
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: {
                                filter: {
                                    nodeId: {
                                        operator: 'eq',
                                        value: nodeId,
                                    },
                                },
                                limit: 1,
                                offset: 0,
                            },
                        },
                    }),
                ])

                if (localNode?.nodeId === nodeId) {
                    await prefetch(
                        queryClient,
                        meshEndpoints.getNodeConfig.queryOptions({
                            input: {},
                        })
                    )
                }
            },
        },
        () => <NodeDetailView />
    )
)
