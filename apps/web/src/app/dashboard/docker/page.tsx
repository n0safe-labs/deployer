import { Suspense } from 'react'

import { dockerEndpoints } from '@/domains/docker/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDocker } from '@/routes'

import { DockerPageSkeleton } from './_components/docker-loading-states'
import { DockerView } from './docker-view'

/**
 * Docker overview — the three lists and the runtime catalog are prefetched for
 * the same node the console is connected to. The engine event stream is a live
 * query (SSE), and `useDockerLiveRefetch` is an event trigger, so neither is
 * prefetched.
 *
 * The engine surface is node-scoped: per request, never server-cached.
 */

export default AuthDashboardDocker.Route(
    page<typeof AuthDashboardDocker.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            // Streamed: the shell renders now, the pending reads are serialized
            // into the stream and the view suspends on the container list.
            stream: true,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    dockerEndpoints.containers.list.queryOptions({
                        input: {
                            query: {
                                limit: 100,
                                offset: 0,
                                sortBy: undefined,
                                sortDirection: undefined,
                                filter: {},
                            },
                        },
                    }),
                    dockerEndpoints.images.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    dockerEndpoints.runtime.snapshot.queryOptions({
                        input: { query: {} },
                    }),
                ])
            },
        },
        () => (
            <Suspense
                fallback={
                    <DockerPageSkeleton
                        label="Loading the engine overview…"
                        columns={5}
                    />
                }
            >
                <DockerView />
            </Suspense>
        )
    )
)
