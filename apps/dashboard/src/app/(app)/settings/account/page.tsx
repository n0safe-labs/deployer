'use client'

import { PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { DataPanel } from './_components/data-panel'
import { PasskeysPanel } from './_components/passkeys-panel'
import { ProfilePanel } from './_components/profile-panel'
import { SecurityPanel } from './_components/security-panel'
import { SessionsPanel } from './_components/sessions-panel'

/**
 * Settings → Account: who you are, how you prove it, where you are signed in, and your data.
 *
 * Each panel reads its own source and carries its own loading, empty, read-error and not-checked
 * states, so one source that is down never blanks the others.
 */
export default function AccountPage() {
    return (
        <PageFrame width="narrow">
            <PageHeader
                title="Account"
                description="Your profile, how you sign in, the devices that are signed in, and the data this platform holds about you."
            />
            <ProfilePanel />
            <SecurityPanel />
            <PasskeysPanel />
            <SessionsPanel />
            <DataPanel />
        </PageFrame>
    )
}
