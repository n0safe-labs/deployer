import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdTeam } from '@/routes'

import { ProjectTeamView } from './team-view'

/**
 * Project → Team.
 *
 * The collaborator list is the first paint and the only read prefetched here.
 * The user profiles behind each `userId` are NOT prefetched: `useUserList` is
 * gated on the caller's `user:list` permission and on the list being non-empty,
 * so whether it runs is client-only knowledge (`useCan` reads the session store).
 *
 * Authenticated, caller-scoped data: under `cacheComponents` the page is dynamic
 * by default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export const instant = false

export default AuthDashboardProjectsProjectIdTeam.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    projectEndpoints.getCollaborators.queryOptions({
                        input: { params: { id: props.params.projectId } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardProjectsProjectIdTeam.$Infer.Props) => (
            <ProjectTeamView />
        )
    )
)
