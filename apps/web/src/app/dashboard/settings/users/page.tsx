import { adminEndpoints } from '@/domains/admin/endpoints'
import { roleEndpoints } from '@/domains/role/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsUsers } from '@/routes'

import { SettingsUsersView } from './users-view'

/**
 * Settings → Users & access.
 *
 * The first page of people and the platform-role catalogue are the page:
 * prefetched with the exact inputs the view's `useAdminListUsers` (limit 20,
 * offset 0) and `usePlatformRoles` (`scope=platform`) send, so the table and its
 * role pickers paint instead of skeletons.
 *
 * The role catalogue still goes through the API's `requireAuth` + `role:read`
 * gate, so it is caller-scoped and not cached with `'use cache'`. The session is
 * hydrated per request by `dashboard/layout.tsx`; `useSession()`'s id marks the
 * "You" row and `useCan(...)` hides actions.
 */
export default AuthDashboardSettingsUsers.Route(
    page(
        {
            cache: { staleTime: 120_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            adminEndpoints.listUsers.queryOptions({
                                input: { query: { limit: 20, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            roleEndpoints.list.queryOptions({
                                input: { query: { scope: 'platform' } },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardSettingsUsers.$Infer.Props) => (
            <SettingsUsersView />
        )
    )
)
