import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerImages } from '@/routes'

import { ImagesSkeleton, ImagesView } from './images-view'
import { imageListInput } from './models'

/**
 * Images — one read, keyed by the URL.
 *
 * The loader builds its input from the same `imageListInput` the view's hook
 * uses, so `?page=2` prefetches page 2 instead of shipping page 1 and refetching
 * (AUDIT F5). There is no deployment read: usage is not the image's fact
 * (AUDIT F2).
 *
 * Engine inventory is node-scoped: per request, never server-cached.
 */

export default AuthDashboardDockerImages.Route(
    page<typeof AuthDashboardDockerImages.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <ImagesSkeleton />,
            loader: ({ queryClient, props }) => {
                void prefetch(
                    queryClient,
                    dockerEndpoints.images.list.queryOptions({
                        input: imageListInput({
                            q: props.searchParams.q,
                            view: props.searchParams.view,
                            sort: props.searchParams.sort,
                            page: props.searchParams.page,
                        }),
                    })
                )
            },
        },
        () => <ImagesView />
    )
)
