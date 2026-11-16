import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerVolumes } from '@/routes'

import { DockerVolumesView } from './volumes-view'

/**
 * Docker volumes.
 *
 * The volume list is the page's only blocking read: prefetching it on the server
 * means the operator sees the real volumes instead of a skeleton, and the client's
 * `useDockerVolumeList()` repaints from the hydrated cache (same query options,
 * same key).
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardDockerVolumes.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    dockerEndpoints.volumes.list.queryOptions({
                        // Same input as `useDockerVolumeList` in the view; a
                        // different key would hydrate nothing and fetch twice.
                        input: { query: { limit: 100, offset: 0 } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardDockerVolumes.$Infer.Props) => (
            <DockerVolumesView />
        )
    )
)
