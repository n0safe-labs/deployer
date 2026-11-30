import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDocker } from '@/routes'

import {
    DOCKER_OVERVIEW_IMAGES_INPUT,
    DOCKER_OVERVIEW_LIST_INPUT,
} from './_utils/overview'
import { DockerSkeleton, DockerView } from './docker-view'

/**
 * Docker engine landing — two inventory reads are prefetched for the engine the
 * console is connected to: containers (the attention and workload bands) and
 * images (the pressure band). The engine event stream is a live query (SSE) and
 * `useDockerLiveRefetch` is an event trigger, so neither is prefetched.
 *
 * The engine surface is node-scoped: per request, never server-cached.
 */

export default AuthDashboardDocker.Route(
    page<typeof AuthDashboardDocker.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <DockerSkeleton />,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    dockerEndpoints.containers.list.queryOptions({
                        input: DOCKER_OVERVIEW_LIST_INPUT,
                    }),
                    dockerEndpoints.images.list.queryOptions({
                        input: DOCKER_OVERVIEW_IMAGES_INPUT,
                    }),
                ])
            },
        },
        () => <DockerView />
    )
)
