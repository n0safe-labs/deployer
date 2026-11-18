'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { Session } from '@deployer/auth'

import { ChangeEmailCard } from '@/components/account/change-email-card'
import {
    PasskeysCard,
    SecurityPostureCard,
} from '@/components/account/security-cards'
import { PageHeader } from '@/components/dashboard'
import { usePasskeys } from '@/domains/account/hooks'
import { useSession } from '@/lib/auth'

import { PasswordSection } from './_components/password-section'
import { StepUpRow } from './_components/step-up-row'

/**
 * Settings → Account → Security.
 *
 * The header states the posture as labelled chips (two-factor on/off and the
 * passkey count) instead of a full-width panel; every card below is neutral.
 * Nothing here reads a secret: the enrolment card shows the one-time TOTP URI,
 * never the stored secret.
 */
export function SecurityView({
    initialSession,
}: {
    initialSession: Session | null
}) {
    const { data: session } = useSession()
    const current = session ?? initialSession
    // Declared on the user by the two-factor plugin. Absent means "not enrolled".
    const twoFactorEnabled = Boolean(
        (current?.user as { twoFactorEnabled?: boolean } | undefined)
            ?.twoFactorEnabled
    )
    const passkeys = usePasskeys()
    const passkeyCount = passkeys.data?.length ?? 0

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings · Account"
                title="Security"
                description="How you prove it is you: the password, the second factor, the passkeys and the recent step-up confirmation."
                chips={[
                    <Badge key="2fa" variant={twoFactorEnabled ? 'default' : 'secondary'}>
                        {twoFactorEnabled ? '2FA on' : '2FA off'}
                    </Badge>,
                    <Badge key="passkeys" variant="outline">
                        {passkeyCount} {passkeyCount === 1 ? 'passkey' : 'passkeys'}
                    </Badge>,
                ]}
            />

            <StepUpRow />

            <ChangeEmailCard />

            <PasswordSection />

            <SecurityPostureCard enabled={twoFactorEnabled} />

            <PasskeysCard />
        </div>
    )
}
