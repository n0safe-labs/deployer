import { PageFrame } from '@/components/dashboard'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettings } from '@/routes'

import { SettingsView } from './settings-view'

/**
 * Settings hub.
 *
 * Navigation only: every area it lists is on a page of its own, and the one live
 * fact it used to show (integration status) belongs to `/settings/integrations`,
 * where the provider catalogue is read (wave 2).
 *
 * The session is not prefetched here: `dashboard/layout.tsx` already hydrates it
 * per request for the whole subtree, which is what `useSettingsAreas` reads to
 * decide which areas this account may see.
 */
export default AuthDashboardSettings.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Settings"
                    description="Everything you can configure about your account and this node — and where to find the settings that live elsewhere."
                    shape="table"
                    rows={4}
                />
            ),
        },
        (_props: typeof AuthDashboardSettings.$Infer.Props) => <SettingsView />
    )
)
