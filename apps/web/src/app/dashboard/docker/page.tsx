import { dockerEndpoints } from '@/domains/docker/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardDocker } from '@/routes'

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
            loader: async ({ queryClient }) => {
                await Promise.all(
                    [
                        queryClient
                            .query(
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
                        queryClient
                            .query(
                                serviceEndpoints.crud.list.queryOptions({
                                    input: { query: { limit: 100, offset: 0 } },
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                dockerEndpoints.runtime.snapshot.queryOptions({
                                    input: { query: {} },
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        DockerView
    )
)
