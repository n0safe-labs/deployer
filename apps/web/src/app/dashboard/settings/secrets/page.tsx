import { PageFrame, RequiresDesktop } from '@/components/dashboard'
import { secretsEndpoints } from '@/domains/secrets/endpoints'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardSettingsSecrets } from '@/routes'

import { SettingsSecretsView } from './secrets-view'

export const metadata = pageMetadata(
    'Secrets',
    'Where each fleet secret is held, by fingerprint'
)

/**
 * Settings → Secrets.
 *
 * The inventory (which node holds which secret, by fingerprint) is the page:
 * prefetch it with the same `{ input: {} }` the view's `useSecretInventory`
 * uses. `useStoredSecrets` only runs while a retirement is being confirmed, so
 * it is not part of the first paint.
 *
 * Session- and permission-scoped: `dashboard/layout.tsx` hydrates the session
 * per request for the whole subtree, and `useCan('platform.secret:read')` reads
 * it to decide between the inventory and the "not for this account" notice.
 */
export default AuthDashboardSettingsSecrets.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Secrets"
                    description="Where each secret is held across the fleet, by fingerprint. A value is never shown here. Each node generates its secrets on first boot and receives the fleet's when it joins."
                    shape="table"
                    rows={8}
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    secretsEndpoints.inventory.queryOptions({ input: {} })
                )
            },
        },
        (_props: typeof AuthDashboardSettingsSecrets.$Infer.Props) => (
            /*
             * Read the fingerprint, never rotate from a phone (wave-4/39 §3.1):
             * the inventory rows open a rotation or retirement, and the value is
             * copied once. Both are credential-bearing, so the page is refused.
             */
            <RequiresDesktop
                eyebrow="Settings · Secrets"
                title="Secrets need a desktop"
                reason="Rotating or retiring a fleet secret is a credential operation with a one-time reveal. A phone can see neither the fingerprint table nor the reveal, so this page is not offered here."
            >
                <SettingsSecretsView />
            </RequiresDesktop>
        )
    )
)
