import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import ModeToggle from '@n0safe-labs/ui/components/shadcn/mode-toggle'

import { DangerZoneCard } from '@/components/account/danger-zone-card'
import { ContrastToggle } from '@/components/a11y/contrast-toggle'
import { DataExportCard } from '@/components/account/data-export-card'
import { PageHeader } from '@/components/dashboard'
import { PushNotificationSettings } from '@/components/push-notifications/PushNotificationSettings'
import { PageTimingLogger } from '@/lib/timing'
import { AuthDashboardSettingsAccount } from '@/routes'

import { ProfileForm } from './profile-form'

/**
 * Settings > Account.
 *
 * Identity and preference only. Credentials — password, two-factor, passkeys,
 * devices and API keys — live on `/settings/account/security` and
 * `/settings/account/sessions`, so this page never mutates a credential and the
 * three jobs behind "account" are visible as three routes instead of one scroll.
 *
 * Uses `SessionRoute` to fetch the session once on the server and hydrate it to
 * the query cache, so the profile form reads it without a loading state.
 */
export default AuthDashboardSettingsAccount.SessionRoute(({ session }) => {
    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Account"
                description="Your profile, how the dashboard looks for you, and the data this platform holds about you."
            />

            <ProfileForm initialSession={session} />

            <Card>
                <CardHeader>
                    <CardTitle>Preferences</CardTitle>
                    <CardDescription>
                        Personal display settings. They only apply to you, in
                        this browser.
                    </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p className="text-sm font-medium">Appearance</p>
                        <p className="text-muted-foreground text-sm">
                            Choose a light or dark theme, or follow your system.
                            Higher contrast thickens every edge and raises the
                            text floor for this browser.
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <ContrastToggle />
                        <ModeToggle />
                    </div>
                </CardContent>
            </Card>

            <PushNotificationSettings />

            <DataExportCard />

            <DangerZoneCard />

            <PageTimingLogger pageName="Settings Account" />
        </div>
    )
})
