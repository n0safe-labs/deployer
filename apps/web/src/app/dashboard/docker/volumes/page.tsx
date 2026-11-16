import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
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
 * Authenticated, per-node data: the response must not be cached by the browser or
 * an intermediary, so the route is dynamic and only the CLIENT cache is fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardDockerVolumes.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await queryClient
                    .query(
                        dockerEndpoints.volumes.list.queryOptions({
                            // Same input as `useDockerVolumeList` in the view; a
                            // different key would hydrate nothing and fetch twice.
                            input: { query: { limit: 100, offset: 0 } },
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: typeof AuthDashboardDockerVolumes.$Infer.Props) => (
            <DockerVolumesView />
        )
    )
)
