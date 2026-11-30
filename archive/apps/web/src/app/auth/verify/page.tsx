'use client'

import * as React from 'react'

import { authClient } from '@/lib/auth'
import { AuthSignin } from '@/routes'

import { AuthAlert } from '../_components/auth-alert'
import { AuthDoor } from '../_components/auth-door'
import { readErrorCode } from '../_utils/copy'
import { useLinkToken } from '../_utils/link-token'
import { useRequestedReturnTarget } from '../_utils/url'

type Outcome =
    | { kind: 'checking' }
    | { kind: 'verified' }
    | { kind: 'error'; code: string }

/**
 * Email-address verification (`WEB-021`).
 *
 * The token is read once after hydration and stripped from the address bar; a
 * valid link therefore shows "Checking the link…" first and never paints the
 * terminal failure into the server HTML (defect D1).
 *
 * The page never offers to resend: verification mail only exists when this
 * deployment has a transport, and the copy says so instead of pretending.
 */
export default function VerifyEmailPage() {
    const link = useLinkToken()
    const [outcome, setOutcome] = React.useState<Outcome>({
        kind: 'checking',
    })
    const returnTo = useRequestedReturnTarget()

    const token = link.state === 'token' ? link.token : null
    const missing = link.state === 'missing'

    // A link with no token is a terminal state, derived rather than assigned in
    // an effect; the fetch below only ever resolves in its own callbacks.
    const shown: Outcome = missing
        ? { kind: 'error', code: 'INVALID_TOKEN' }
        : outcome

    React.useEffect(() => {
        if (token === null) return

        let active = true
        void authClient
            .$fetch<{ status?: boolean; user?: unknown }>(
                `/verify-email?token=${encodeURIComponent(token)}`,
                { method: 'GET' }
            )
            .then((result) => {
                if (!active) return
                if (result.error) {
                    setOutcome({
                        kind: 'error',
                        code: readErrorCode(result.error, 'INVALID_TOKEN'),
                    })
                    return
                }
                setOutcome({ kind: 'verified' })
            })
            .catch(() => {
                if (active) setOutcome({ kind: 'error', code: 'NETWORK' })
            })

        return () => {
            active = false
        }
    }, [token])

    return (
        <AuthDoor
            eyebrow="Verify"
            title="Verify your email address"
            description="Confirms that this address belongs to your account."
            footer={
                <p>
                    <AuthSignin.Link
                        search={{ returnTo }}
                        className="text-foreground underline-offset-2 hover:underline"
                    >
                        Go to sign in
                    </AuthSignin.Link>
                </p>
            }
        >
            {shown.kind === 'checking' ? (
                <p className="text-muted-foreground text-sm" aria-busy="true">
                    Checking the link…
                </p>
            ) : shown.kind === 'verified' ? (
                <div
                    role="status"
                    className="border-border/60 rounded-md border px-3 py-2.5"
                >
                    <p className="text-sm font-medium">Address verified</p>
                    <p className="text-muted-foreground mt-1 text-[13px]">
                        Every address on this account can now be used to sign in
                        and receive notifications.
                    </p>
                </div>
            ) : (
                <AuthAlert
                    code={shown.code}
                    detail="Verification mail is only sent when this deployment has a mail transport; if it does not, an administrator has to confirm the address."
                />
            )}
        </AuthDoor>
    )
}
