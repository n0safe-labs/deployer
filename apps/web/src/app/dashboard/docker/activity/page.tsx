import { dockerEndpoints } from '@/domains/docker/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardDockerActivity } from '@/routes'

import { DockerPageSkeleton } from '../_components/docker-loading-states'

import {
    activityListInput,
    activitySortDirection,
} from './_utils/activity-query'
import { DockerActivityView } from './activity-view'

/**
 * Docker activity.
 *
 * The persisted page is the only blocking read; live events merge in over the
 * stream afterwards. The input is derived from the same URL the view reads, so
 * the hydrated cache and the client's first read share one key (page and sort
 * included) instead of fetching twice.
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardDockerActivity.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <DockerPageSkeleton
                    label="Loading runtime activity…"
                    columns={4}
                />
            ),
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the table's own error state shows it.
                await prefetch(
                    queryClient,
                    dockerEndpoints.runtime.activity.list.queryOptions({
                        input: activityListInput(
                            props.searchParams.page,
                            activitySortDirection(props.searchParams.sort)
                        ),
                    })
                )
            },
        },
        (_props: typeof AuthDashboardDockerActivity.$Infer.Props) => (
            <DockerActivityView />
        )
    )
)
