import { RequiresDesktop } from '@/components/dashboard'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdSettings } from '@/routes'

import { DashboardProjectSettingsView } from './settings-view'

import type { SettingsSection } from './_utils/sections'

/**
 * Project settings.
 *
 * The project read is the surface's first paint: prefetching it on the server
 * means the section nav and the facts every section needs (owner, counts, zone)
 * are already there, and the client's `useProject()` repaints from the hydrated
 * cache (same query options, same key). Each section fetches only its own body.
 *
 * Authenticated, per-node data: under `cacheComponents` the page is dynamic by
 * default, so the loader runs per request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjectsProjectIdSettings.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="form"
                    count={3}
                    label="Loading project settings…"
                />
            ),
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    projectEndpoints.findById.queryOptions({
                        input: { params: { id: props.params.projectId } },
                    })
                )
            },
        },
        (_props: {
            params: { projectId: string }
            searchParams: { section: SettingsSection }
        }) => (
            /*
             * Desktop-only (wave-4/39 §3.1): general, access, domains and the
             * danger zone are destructive or credential-bearing. The project
             * overview stays readable on a phone; settings do not.
             */
            <RequiresDesktop
                eyebrow="Project settings"
                title="Project settings need a desktop"
                reason="Renaming the project, changing who can reach it, moving its domains and deleting it are one settings record with a danger zone. None of that belongs in a thumb's reach."
            >
                <DashboardProjectSettingsView />
            </RequiresDesktop>
        )
    )
)
