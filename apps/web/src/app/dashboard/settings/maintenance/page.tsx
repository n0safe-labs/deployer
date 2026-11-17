import { PageFrame } from '@/components/dashboard'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch, prefetchAll, prefetchAndGet } from '@/lib/server/query'
import { AuthDashboardSettingsMaintenance } from '@/routes'

import { SettingsMaintenanceView } from './maintenance-view'

/**
 * Settings → Maintenance.
 *
 * Three cards, four reads: the Docker runtime snapshot, the project list, the
 * first project's deployment config (the card follows the first project until
 * one is picked) and the service list behind the retention table. All are
 * prefetched with the inputs their hooks use, so the page paints real numbers
 * and the retention table instead of skeletons.
 *
 * Session- and permission-scoped (platform administrators only): the session is
 * hydrated per request by `dashboard/layout.tsx` for the whole subtree.
 */
export default AuthDashboardSettingsMaintenance.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Maintenance"
                    description="Docker disk usage on this node and the deployment retention the platform stores. Anything the API cannot enforce is labelled instead of presented as working."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each card owns its error state.
                const projects = await prefetchAndGet<{
                    data: { id: string }[]
                }>(
                    queryClient,
                    projectEndpoints.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    })
                )

                await prefetchAll(queryClient, [
                    dockerEndpoints.runtime.snapshot.queryOptions({
                        input: { query: {} },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])

                // Dependent read: the cleanup card selects the first project
                // until one is chosen, so key its config exactly as the hook will.
                const projectId = projects?.data[0]?.id
                if (projectId !== undefined) {
                    await prefetch(
                        queryClient,
                        projectEndpoints.getDeploymentConfig.queryOptions({
                            input: { params: { id: projectId } },
                        })
                    )
                }
            },
        },
        (_props: typeof AuthDashboardSettingsMaintenance.$Infer.Props) => (
            <SettingsMaintenanceView />
        )
    )
)
