import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardNodesNodeId } from '@/routes'

import { NodeDetailView } from './node-detail-view'

/**
 * Node workspace — the registry, this node's allocations, the Swarm inventory,
 * the local mesh identity and the node's deployment runs are prefetched from the
 * route param. The config read is prefetched only when this node is the local
 * one, matching the view's `enabled: isLocal`. The tabs' extra reads
 * (Swarm resources, etc.) mount on demand and are not part of first paint.
 *
 * All reads are node/permission scoped: per request, never server-cached.
 */

export default AuthDashboardNodesNodeId.Route(
    page<typeof AuthDashboardNodesNodeId.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const nodeId = props.params.nodeId

                const [localNode] = await Promise.all([
                    queryClient
                        .query(
                            meshEndpoints.getLocalNode.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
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
                                input: { query: { serverNodeId: nodeId } },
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
                            deploymentEndpoints.list.queryOptions({
                                input: {
                                    query: {
                                        filter: {
                                            nodeId: {
                                                operator: 'eq',
                                                value: nodeId,
                                            },
                                        },
                                        limit: 10,
                                        offset: 0,
                                    },
                                },
                            })
                        )
                        .catch(() => undefined),
                ])

                if (localNode?.nodeId === nodeId) {
                    await queryClient
                        .query(
                            meshEndpoints.getNodeConfig.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined)
                }
            },
        },
        NodeDetailView
    )
)
