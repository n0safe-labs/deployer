import { PageFrame } from '@/components/dashboard'
import { roleEndpoints } from '@/domains/role/endpoints'
import { bffEndpoints } from '@/domains/bff/endpoints'
import { hydrateCached } from '@/lib/server/cache'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { platformRoles } from '@/lib/server/reads/roles'
import { cookieHeader } from '@/lib/server/reads/session'
import { AuthDashboardSettingsUsers } from '@/routes'

import { SettingsUsersView } from './users-view'

/**
 * Settings → Users & access.
 *
 * The first page of people and the platform-role catalogue are the page:
 * prefetched with the exact inputs the view's `useUserList` (limit 20, offset 0,
 * no search filter) and `usePlatformRoles` (`scope=platform`) send, so the table
 * and its role pickers paint instead of skeletons.
 *
 * The list is the identity service's own `user.list` contract — the same one the
 * view filters against — rather than a wrapper with its own query key, so a
 * server-side search and the prefetched first page share one cache entry.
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
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Users & access"
                    description="See who can sign in to this platform, what each person is allowed to do, and suspend or remove access when needed."
                />
            ),
            loader: async ({ queryClient }) => {
                const roles = roleEndpoints.list.queryOptions({
                    input: { query: { scope: 'platform' } },
                })
                const cookie = await cookieHeader()
                await Promise.all([
                    // Caller-scoped: per request, never shared.
                    prefetch(
                        queryClient,
                        bffEndpoints.listUsers.queryOptions({
                            input: { query: { limit: 20, offset: 0 } },
                        })
                    ),
                    // Shared cache, keyed by the credential the read presents.
                    hydrateCached(queryClient, roles.queryKey, () =>
                        platformRoles(cookie)
                    ),
                ])
            },
        },
        (_props: typeof AuthDashboardSettingsUsers.$Infer.Props) => (
            <SettingsUsersView />
        )
    )
)
