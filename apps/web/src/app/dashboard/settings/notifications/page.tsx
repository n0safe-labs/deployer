import { PageFrame } from '@/components/dashboard'
import { notificationEndpoints } from '@/domains/notifications/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardSettingsNotifications } from '@/routes'

import { SettingsNotificationsView } from './notifications-view'

/**
 * Settings → Notifications.
 *
 * The channel list is the page: prefetch it with the same `{ input: {} }` the
 * view's `useNotificationChannels` uses, so the grid paints instead of a
 * skeleton. Session- and permission-scoped: `useCan('push:stats')` reads the
 * session `dashboard/layout.tsx` already hydrated.
 */
export default AuthDashboardSettingsNotifications.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Notifications"
                    description="Where alerts are delivered and which events each channel receives. A target is write-only: the list shows a mask, never the URL or secret."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    notificationEndpoints.list.queryOptions({ input: {} })
                )
            },
        },
        (_props: typeof AuthDashboardSettingsNotifications.$Infer.Props) => (
            <SettingsNotificationsView />
        )
    )
)
