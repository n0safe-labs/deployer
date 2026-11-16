'use client'

import { MailCheck, TriangleAlert } from 'lucide-react'
import * as React from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { authClient } from '@/lib/auth'
import { AuthSignin } from '@/routes'

/** The verification token, read once from the URL (no prerender-time suspension). */
function readToken(): string {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('token') ?? ''
}

type Outcome =
    | { kind: 'checking' }
    | { kind: 'verified' }
    | { kind: 'error'; message: string }

/**
 * Email-address verification (`WEB-021`).
 *
 * The token comes from the verification mail Better Auth sends when the
 * deployment configured a transport. There is no way to verify an address
 * without that mail, so the page never offers to resend one; it states the
 * outcome and the way to sign in.
 */
function VerifyEmailPage() {
    const [token] = React.useState(readToken)
    const [outcome, setOutcome] = React.useState<Outcome>(
        token === ''
            ? { kind: 'error', message: 'This link has no token.' }
            : { kind: 'checking' }
    )

    React.useEffect(() => {
        if (token === '') return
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
                        message:
                            result.error.message ??
                            'The link is invalid or has expired.',
                    })
                    return
                }
                setOutcome({ kind: 'verified' })
            })
            .catch((error: unknown) => {
                if (!active) return
                setOutcome({
                    kind: 'error',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'The verification request failed.',
                })
            })
        return () => {
            active = false
        }
    }, [token])

    return (
        <div className="flex min-h-dvh items-center justify-center p-6">
            <Card className="w-full max-w-md">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        {outcome.kind === 'verified' ? (
                            <MailCheck className="size-5" />
                        ) : (
                            <TriangleAlert className="size-5" />
                        )}
                        Verify your email address
                    </CardTitle>
                    <CardDescription>
                        Confirms that this address belongs to your account.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {outcome.kind === 'checking' ? (
                        <p className="text-muted-foreground text-sm">
                            Checking the link…
                        </p>
                    ) : outcome.kind === 'verified' ? (
                        <Alert>
                            <MailCheck className="size-4" />
                            <AlertTitle>Address verified</AlertTitle>
                            <AlertDescription>
                                Every address on this account can now be used to
                                sign in and receive notifications.
                            </AlertDescription>
                        </Alert>
                    ) : (
                        <Alert variant="destructive">
                            <TriangleAlert className="size-4" />
                            <AlertTitle>
                                This link could not be verified
                            </AlertTitle>
                            <AlertDescription>
                                {outcome.message} Verification mail is only sent
                                when this deployment has a mail transport; if it
                                does not, an administrator has to confirm the
                                address.
                            </AlertDescription>
                        </Alert>
                    )}
                    <Button asChild className="w-full">
                        <AuthSignin.Link>Go to sign in</AuthSignin.Link>
                    </Button>
                </CardContent>
            </Card>
        </div>
    )
}

// NOT wrapped in the route builder: this page has no params and no search schema,
// so the wrapper would add nothing but a `useSearchParams` read — which suspends
// during SSR and emptied the static HTML, taking the "no token" message with it.
// A plain client page renders its initial state on the server and hydrates.
export default VerifyEmailPage
