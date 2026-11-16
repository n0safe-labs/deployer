import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardDockerImages } from '@/routes'

import { ImagesView } from './images-view'

/**
 * Docker images — the image inventory and the deployment history that gives it
 * usage numbers are both prefetched for the first paint. The image event stream
 * is an SSE observable and is not prefetched.
 *
 * Engine inventory is node-scoped: per request, never server-cached.
 */

export default AuthDashboardDockerImages.Route(
    page<typeof AuthDashboardDockerImages.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                await Promise.all(
                    [
                        queryClient
                            .query(
                                deploymentEndpoints.list.queryOptions({
                                    input: {
                                        query: { limit: 100, offset: 0 },
                                    },
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                dockerEndpoints.images.list.queryOptions({
                                    input: { query: { limit: 100, offset: 0 } },
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        ImagesView
    )
)
