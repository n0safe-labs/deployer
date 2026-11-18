'use client'

import { CheckCircle2, KeyRound, TriangleAlert } from 'lucide-react'
import * as React from 'react'
import { toast } from 'sonner'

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
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import { useAcceptInvitation } from '@/domains/invitation/hooks'
import { authClient } from '@/lib/auth'
import { AuthDashboard } from '@/routes'

type Phase =
    | { kind: 'invalid'; message: string }
    | { kind: 'ready' }
    | { kind: 'done' }

/** The invitation token, read once from the URL. */
function readToken(): string {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('token') ?? ''
}

/**
 * Drop `?token=` from the address bar after the first read.
 *
 * A token that stays in the URL is in browser history, in a screenshot and in the `Referer` of the next navigation
 * (`AUDIT` D1). The same treatment as the setup claim page.
 */
function stripToken(): void {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (!url.searchParams.has('token')) return
    url.searchParams.delete('token')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * Invitation acceptance (`AUTH-065`).
 *
 * The token is the credential: it is hashed at rest, single use, and spent in the same transaction that writes the
 * account. There is no "check" round trip — the API answers with the account it created, so the page cannot describe an
 * invitation it has not already accepted.
 */
function InviteView() {
    const accept = useAcceptInvitation()
    const [token] = React.useState(readToken)
    const [phase, setPhase] = React.useState<Phase>(() =>
        readToken() === ''
            ? { kind: 'invalid', message: 'This link has no invitation token.' }
            : { kind: 'ready' }
    )
    const [name, setName] = React.useState('')
    const [password, setPassword] = React.useState('')

    React.useEffect(() => {
        stripToken()
    }, [])

    const submit = async () => {
        try {
            const accepted = await accept.mutateAsync({
                token,
                name: name.trim(),
                password,
            })

            const signedIn = await authClient.signIn.email({
                email: accepted.email,
                password,
            })
            if (signedIn.error) {
                // Acceptance succeeded; only the convenience sign-in failed.
                toast.success(
                    'Account set up. Sign in with your new password.'
                )
                setPhase({ kind: 'done' })
                return
            }
            window.location.assign(AuthDashboard())
        } catch (error) {
            toast.error(
                error instanceof Error
                    ? error.message
                    : 'The invitation could not be accepted'
            )
        }
    }

    return (
        <main
            id="main-content"
            tabIndex={-1}
            className="flex min-h-dvh items-center justify-center p-6"
        >
            <Card className="w-full max-w-md">
                <CardHeader>
                    <h1 className="flex items-center gap-2 text-sm font-medium">
                        <KeyRound className="size-5" />
                        Accept your invitation
                    </h1>
                    <CardDescription>
                        Set a password to finish creating your account. No email
                        is sent by this install — your administrator shares this
                        link with you directly.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {phase.kind === 'invalid' && (
                        <Alert variant="destructive">
                            <TriangleAlert className="size-4" />
                            <AlertTitle>
                                This invitation cannot be used
                            </AlertTitle>
                            <AlertDescription>
                                {phase.message}
                                <span className="mt-2 block">
                                    Ask the administrator who invited you for a
                                    new link. This install sends no email.
                                </span>
                            </AlertDescription>
                        </Alert>
                    )}

                    {phase.kind === 'done' && (
                        <Alert>
                            <CheckCircle2 className="size-4" />
                            <AlertTitle>Account ready</AlertTitle>
                            <AlertDescription>
                                Sign in with your email and the password you
                                just set.
                            </AlertDescription>
                        </Alert>
                    )}

                    {phase.kind === 'ready' && (
                        <>
                            <div className="space-y-2">
                                <Label htmlFor="invite-name">Your name</Label>
                                <Input
                                    id="invite-name"
                                    value={name}
                                    autoComplete="name"
                                    onChange={(event) => {
                                        setName(event.target.value)
                                    }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="invite-password">
                                    Password
                                </Label>
                                <Input
                                    id="invite-password"
                                    type="password"
                                    value={password}
                                    autoComplete="new-password"
                                    aria-invalid={
                                        password.length > 0 &&
                                        password.length < 8
                                            ? true
                                            : undefined
                                    }
                                    onChange={(event) => {
                                        setPassword(event.target.value)
                                    }}
                                />
                                <p className="text-muted-foreground text-xs">
                                    At least eight characters.
                                </p>
                            </div>
                            <Button
                                className="w-full"
                                disabled={
                                    accept.isPending ||
                                    name.trim() === '' ||
                                    password.length < 8
                                }
                                onClick={() => void submit()}
                            >
                                {accept.isPending
                                    ? 'Setting up…'
                                    : 'Set up my account'}
                            </Button>
                        </>
                    )}
                </CardContent>
            </Card>
        </main>
    )
}

export { InviteView }
