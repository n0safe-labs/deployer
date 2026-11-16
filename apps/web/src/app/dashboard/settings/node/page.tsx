import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { setupEndpoints } from '@/domains/setup/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsNode } from '@/routes'

import { SettingsNodeView } from './node-view'

/**
 * Settings → This node.
 *
 * Every plain read the three cards issue on mount is prefetched with the same
 * input their hooks use: the per-node network configs, the fleet servers, the
 * domain gate, this node's config (the selector starts on the current node, so
 * `nodeId` is absent), the persisted node configuration and the public access
 * point snapshot. The topology and access-point SSE streams are left to the
 * client: they are long-lived subscriptions, not first-paint reads.
 *
 * `useNodeStatus` is the exception with a reason: it is hand-keyed
 * (`['setup', 'nodeStatus']`) and reads `document.cookie`, so it has no server
 * query options. The same key is filled from the server call here.
 *
 * Session- and permission-scoped (platform administrators only): the session is
 * hydrated per request by `dashboard/layout.tsx` for the whole subtree.
 */
const NODE_STATUS_KEY = ['setup', 'nodeStatus'] as const

export default AuthDashboardSettingsNode.Route(
    page(
        {
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each card owns its error state.
                const [nodeStatus] = await Promise.all([
                    setupEndpoints.getNodeStatus.call({}).catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.listNodeNetworkConfigs.queryOptions(
                                { input: {} }
                            )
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
                            reachabilityEndpoints.checkDomainGate.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getNodeNetworkConfig.queryOptions(
                                { input: { nodeId: undefined } }
                            )
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            meshEndpoints.getNodeConfig.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getPublicAccessPoint.queryOptions(
                                { input: {} }
                            )
                        )
                        .catch(() => undefined),
                ])

                if (nodeStatus !== undefined) {
                    queryClient.setQueryData(NODE_STATUS_KEY, nodeStatus)
                }
            },
        },
        (_props: typeof AuthDashboardSettingsNode.$Infer.Props) => (
            <SettingsNodeView />
        )
    )
)
