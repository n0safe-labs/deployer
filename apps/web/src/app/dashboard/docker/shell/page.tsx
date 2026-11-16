import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerShell } from '@/routes'

import { DockerShellView } from './shell-view'

/**
 * Container shell.
 *
 * The container list is the page's only blocking read: prefetching it on the
 * server means the operator picks a container instead of watching a skeleton, and
 * the client's `useDockerContainerList()` repaints from the hydrated cache (same
 * query options, same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardDockerShell.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    dockerEndpoints.containers.list.queryOptions({
                        // Same input as `useDockerContainerList` in the view (the
                        // hook normalises the list query); a different key would
                        // hydrate nothing and fetch twice.
                        input: {
                            query: { limit: 100, offset: 0, filter: {} },
                        },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardDockerShell.$Infer.Props) => (
            <DockerShellView />
        )
    )
)
