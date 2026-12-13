'use client'

import { PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { impersonationState } from '@/domains/settings/impersonation'
import { useSession } from '@/lib/auth'

import { DataPanel } from './_components/panels/data-panel'
import { ImpersonationBanner } from './_components/impersonation-banner'
import { PasskeysPanel } from './_components/panels/passkeys-panel'
import { ProfilePanel } from './_components/panels/profile-panel'
import { SecurityPanel } from './_components/panels/security-panel'
import { SessionsPanel } from './_components/panels/sessions-panel'

/**
 * Settings → Account: who you are, how you prove it, where you are signed in, and your data.
 *
 * Each panel reads its own source and carries its own loading, empty, read-error and not-checked
 * states, so one source that is down never blanks the others. An impersonated session is
 * read-only unless the auth server says its write step-up happened; the banner explains why and
 * every credential/data control receives the same `readOnly` decision.
 */
export default function AccountPage() {
    const { data: session } = useSession()
    const state = impersonationState(session?.session)

    return (
        <PageFrame width="narrow">
            <PageHeader
                title="Account"
                description="Your profile, how you sign in, the devices that are signed in, and the data this platform holds about you."
            />
            <ImpersonationBanner
                state={state}
                accountName={session?.user.name ?? null}
                accountEmail={session?.user.email ?? null}
            />
            <ProfilePanel readOnly={state.readOnly} />
            <SecurityPanel readOnly={state.readOnly} />
            <PasskeysPanel readOnly={state.readOnly} />
            <SessionsPanel readOnly={state.readOnly} />
            <DataPanel readOnly={state.readOnly} />
        </PageFrame>
    )
}
