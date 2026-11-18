import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDockerStorage } from '@/routes'

import { NETWORK_READ_LIMIT, VOLUME_READ_LIMIT } from './_utils/limits'
import { DockerStorageSkeleton, DockerStorageView } from './storage-view'

/**
 * Docker storage — volumes and networks behind one route, `?kind=` picks the
 * list and `?volume=` / `?network=` opens the facts sheet.
 *
 * The active kind is read whole (the list is an inventory: search, usage and
 * sort are applied to it client-side, because the contract's `name` filter is a
 * no-op and no usage predicate exists). The other kind is read for its count
 * only — one row, `meta.total`. Both reads use the exact input the view's hooks
 * use, so switching kind repaints from the hydrated cache.
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardDockerStorage.Route(
    page<typeof AuthDashboardDockerStorage.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <DockerStorageSkeleton />,
            loader: async ({ queryClient, props }) => {
                const kind = props.searchParams.kind
                // The client owns the error: a failed prefetch must not fail the
                // render — each list shows its own error state.
                await prefetchAll(queryClient, [
                    dockerEndpoints.volumes.list.queryOptions({
                        input: {
                            query: {
                                limit:
                                    kind === 'volumes' ? VOLUME_READ_LIMIT : 1,
                                offset: 0,
                            },
                        },
                    }),
                    dockerEndpoints.networks.list.queryOptions({
                        input: {
                            query: {
                                limit:
                                    kind === 'networks' ? NETWORK_READ_LIMIT : 1,
                                offset: 0,
                            },
                        },
                    }),
                ])
            },
        },
        () => <DockerStorageView />
    )
)
