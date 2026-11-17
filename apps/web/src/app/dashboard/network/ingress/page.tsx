import { PageFrame } from '@/components/dashboard'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardNetworkIngress } from '@/routes'

import { NetworkIngressView } from './ingress-view'

/**
 * Ingress & edge.
 *
 * The ingress snapshot is this page's only read: prefetching it on the server
 * means the operator sees the real lanes instead of a skeleton, and the client's
 * `useIngress()` repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardNetworkIngress.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Network"
                    title="Ingress & edge"
                    description="How clients reach the stack. A lane is one way in (local, private or public) and can be on alongside the others; each route picks the lanes it is visible on. A door is the listener a node runs for a lane. The edge provider is the one service that carries the public lane to the internet."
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
        (_props: typeof AuthDashboardNetworkIngress.$Infer.Props) => (
            <NetworkIngressView />
        )
    )
)
