import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerImagesImageId } from '@/routes'

import { ImageDetailSkeleton, ImageDetailView } from './image-detail-view'

/**
 * One image, at its own address (AUDIT F4; wave-4/12 §3: "the image is a
 * route"). The inspect read is the only prefetched one — layers, labels,
 * runtime config and container references all arrive in that payload.
 */

export default AuthDashboardDockerImagesImageId.Route(
    page<typeof AuthDashboardDockerImagesImageId.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <ImageDetailSkeleton />,
            loader: ({ queryClient, props }) => {
                void prefetch(
                    queryClient,
                    dockerEndpoints.images.inspect.queryOptions({
                        input: { query: { imageId: props.params.imageId } },
                    })
                )
            },
        },
        ({ params, searchParams }) => (
            <ImageDetailView imageId={params.imageId} tab={searchParams.tab} />
        )
    )
)
