import { PageFrame } from '@/components/dashboard'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardNetworkMesh } from '@/routes'

import { NetworkMeshView } from './mesh-view'

/**
 * Mesh.
 *
 * The ingress snapshot is this page's only read: prefetching it on the server
 * means the operator sees the real roster instead of a skeleton, and the client's
 * `useIngress()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardNetworkMesh.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Network"
                    title="Mesh"
                    description="The private WireGuard network under everything: Swarm, the private lane and the node doors use these addresses. No member is in charge — each one holds the whole roster."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    reachabilityEndpoints.getIngress.queryOptions({
                        input: {},
                    })
                )
            },
        },
        (_props: typeof AuthDashboardNetworkMesh.$Infer.Props) => (
            <NetworkMeshView />
        )
    )
)
