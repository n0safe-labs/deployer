import { Suspense } from 'react'

import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDockerImages } from '@/routes'

import { ImagesSkeleton, ImagesView } from './images-view'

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
            // Streamed: the inventory suspends on the image list; the deployment
            // window fills in behind it.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: { limit: 100, offset: 0 },
                        },
                    }),
                    dockerEndpoints.images.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        () => (
            <Suspense fallback={<ImagesSkeleton />}>
                <ImagesView />
            </Suspense>
        )
    )
)
