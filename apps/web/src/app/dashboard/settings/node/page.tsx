import { PageFrame, RequiresDesktop } from '@/components/dashboard'
import { meshEndpoints } from '@/domains/mesh/endpoints'
import { setupEndpoints } from '@/domains/setup/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardSettingsNode } from '@/routes'

import { SettingsNodeView } from './node-view'

/**
 * Settings → Node configuration.
 *
 * Prefetches exactly the reads the page makes: the persisted node configuration
 * and this node's setup status. The address, fleet and reachability reads that
 * used to live here belonged to the deleted identity section and are gone with
 * it. The topology and access-point SSE streams stay client-side.
 *
 * `useNodeStatus` is hand-keyed (`['setup', 'nodeStatus']`) and reads
 * `document.cookie`, so it has no server query options; the same key is filled
 * from the server call here.
 *
 * Session- and permission-scoped: `dashboard/layout.tsx` hydrates the session per
 * request, and the view gates on `settings:manage`.
 */
const NODE_STATUS_KEY = ['setup', 'nodeStatus'] as const

export default AuthDashboardSettingsNode.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Node configuration"
                    description="The configuration this node loads on startup and the database it uses. Most changes apply on the next service restart."
                    shape="form"
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each card owns its error state.
                const [nodeStatus] = await Promise.all([
                    setupEndpoints.getNodeStatus
                        .call({})
                        .catch(() => undefined),
                    prefetch(
                        queryClient,
                        meshEndpoints.getNodeConfig.queryOptions({
                            input: {},
                        })
                    ),
                ])

                if (nodeStatus !== undefined) {
                    queryClient.setQueryData(NODE_STATUS_KEY, nodeStatus)
                }
            },
        },
        (_props: typeof AuthDashboardSettingsNode.$Infer.Props) => (
            /*
             * Node configuration is the box's own file, database URL and
             * restart control (wave-4/39 §3.1). It is the surface that can take
             * the node down, so the phone refuses it.
             */
            <RequiresDesktop
                eyebrow="Settings · Node"
                title="Node configuration needs a desktop"
                reason="This page writes the node's configuration file, its database URL and its restart. A mistyped line here takes the node offline, so it is refused on a phone."
            >
                <SettingsNodeView />
            </RequiresDesktop>
        )
    )
)
