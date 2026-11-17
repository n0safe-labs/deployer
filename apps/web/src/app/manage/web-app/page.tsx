import { createSessionQueryOptions } from '@deployer/auth/react/session/server'

import { PageFrame } from '@/components/dashboard'
import { managedWebEndpoints } from '@/domains/managed-web/endpoints'
import { getSessionFromCookie } from '@/lib/auth/cookie-session'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { ManageWebApp } from '@/routes'

import { ManageWebAppView } from './web-app-view'

/**
 * Managed Web App console.
 *
 * The appliance state (enabled flag, public surface, tunnel, health) is the
 * page: prefetched with the same `{ input: {} }` the view's
 * `useManagedWebState` reads, so the console paints its real panel instead of
 * three skeletons. The state read is public by design; the mutations are
 * platform-admin operations.
 *
 * The session is prefetched per request (never cached): this page is outside the
 * dashboard layout, so nothing else hydrates it, and `useIsPlatformAdmin` and
 * the signed-in name decide between the controls and "Administrators only".
 */
const session = createSessionQueryOptions({
    fetchSession: getSessionFromCookie,
})

export default ManageWebApp.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Deployer · Web Appliance"
                    title="Managed Web App"
                    description="A single console URL for both visuals — Traefik serves this page while the app runs, and the API fallback when it stops."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the console shows its own "unreachable" state.
                await prefetchAll(queryClient, [
                    session,
                    managedWebEndpoints.getState.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        (_props: typeof ManageWebApp.$Infer.Props) => <ManageWebAppView />
    )
)
