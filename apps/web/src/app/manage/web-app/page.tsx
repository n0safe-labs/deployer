import { createSessionQueryOptions } from '@deployer/auth/react/session/server'

import { PageFrame } from '@/components/dashboard'
import { managedWebEndpoints } from '@/domains/managed-web/endpoints'
import { isPlatformAdminRole } from '@/lib/access/platform-role.rules'
import type { Session } from '@/lib/auth'
import { getSessionFromCookie } from '@/lib/auth/cookie-session'
import { page } from '@/lib/server/loader'
import { prefetchAll, prefetchAndGet } from '@/lib/server/query'
import { ManageWebApp } from '@/routes'

import { ManageWebAppView } from './web-app-view'

import type { Metadata } from 'next'

/**
 * Managed Web App console.
 *
 * The appliance state (enabled flag, public surface, tunnel, health) is the
 * page: prefetched with the same `{ input: {} }` the view's
 * `useManagedWebState` reads, so the console paints its real panel instead of
 * three skeletons. The state read is public by design; the mutations are
 * platform-admin operations.
 *
 * The state is only prefetched for platform administrators: an anonymous
 * response must not carry the reach points (hostname, custom origin, tunnel).
 *
 * The session is prefetched per request (never cached): this page is outside the
 * dashboard layout, so nothing else hydrates it, and `useIsPlatformAdmin` and
 * the signed-in name decide between the controls and "Administrators only".
 */
const session = createSessionQueryOptions({
    fetchSession: getSessionFromCookie,
})

export const metadata: Metadata = {
    title: 'Web appliance',
    description: 'Managed web app console',
}

export default ManageWebApp.Route(
    page(
        {
            fallback: (
                <main
                    id="main-content"
                    tabIndex={-1}
                    className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-4 py-10"
                >
                    <PageFrame
                        eyebrow="Deployer · Web Appliance"
                        title="Managed Web App"
                        description="A single console URL for both visuals — Traefik serves this page while the app runs, and the API fallback when it stops."
                    />
                </main>
            ),
            loader: async ({ queryClient }) => {
                const current = await prefetchAndGet<Session | null>(
                    queryClient,
                    session
                )
                // The client owns the error: a failed prefetch must not fail the
                // render — the console shows its own "unreachable" state.
                if (isPlatformAdminRole(current?.user.role)) {
                    await prefetchAll(queryClient, [
                        managedWebEndpoints.getState.queryOptions({
                            input: {},
                        }),
                    ])
                }
            },
        },
        (_props: typeof ManageWebApp.$Infer.Props) => <ManageWebAppView />
    )
)
