'use client'

import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { useLinkToken } from '@/app/auth/_utils/link-token'
import { Form, FormField } from '@/components/forms'
import { PublicShell } from '@/components/public/PublicShell'
import { useAcceptInvitation } from '@/domains/invitation/hooks'
import { authClient } from '@/lib/auth'
import { AuthDashboard, AuthSignin } from '@/routes'

/**
 * Invitation acceptance (`AUTH-065`).
 *
 * The token is the credential: it is hashed at rest, single use, and spent in the
 * same transaction that writes the account. There is no "check" round trip, so
 * this page cannot name the invited email or role before acceptance — it does
 * not pretend to.
 *
 * The token is read after mount by the shared `useLinkToken` (never in a
 * render-time initializer): a valid link must not paint "cannot be used" in the
 * server HTML and then flip (AUDIT D1). The form is a real `<form>` (AUDIT D2),
 * so Enter and password managers work, and the password is typed twice.
 */
export function InviteView() {
    const accept = useAcceptInvitation()
    const link = useLinkToken('token')
    const [finished, setFinished] = React.useState(false)
    const [name, setName] = React.useState('')
    const [password, setPassword] = React.useState('')
    const [confirm, setConfirm] = React.useState('')
    const [error, setError] = React.useState<string | null>(null)

    const submit = async (token: string): Promise<void> => {
        setError(null)
        if (name.trim() === '' || password.length < 8 || confirm !== password) {
            return
        }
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
                setFinished(true)
                return
            }
            window.location.assign(AuthDashboard())
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : 'The invitation could not be accepted'
            )
        }
    }

    if (link.state === 'checking') {
        return (
            <PublicShell
                eyebrow="Deployer · Invitation"
                title="Accept your invitation"
                description="Checking the link…"
            />
        )
    }

    if (link.state === 'missing') {
        return (
            <PublicShell
                eyebrow="Deployer · Invitation"
                title="This invitation cannot be used"
                description="This link has no invitation token."
                footer="This install sends no email. Your administrator shares the link with you directly."
                actions={
                    <Button asChild size="sm" variant="outline">
                        <AuthSignin.Link>Sign in</AuthSignin.Link>
                    </Button>
                }
            >
                <p className="text-muted-foreground text-sm">
                    Ask the administrator who invited you for a new link. An
                    invitation is single use, and an expired one is not extended
                    here.
                </p>
            </PublicShell>
        )
    }

    if (finished) {
        return (
            <PublicShell
                eyebrow="Deployer · Invitation"
                title="Account ready"
                description="Sign in with your email and the password you just set."
                actions={
                    <Button asChild size="sm">
                        <AuthSignin.Link>Sign in</AuthSignin.Link>
                    </Button>
                }
            />
        )
    }

    return (
        <PublicShell
            eyebrow="Deployer · Invitation"
            title="Accept your invitation"
            description="Set a password to finish creating your account. No email is sent by this install — your administrator shares this link with you directly."
        >
            <Form
                onSubmit={() => void submit(link.token)}
                pending={accept.isPending}
                className="space-y-4"
            >
                <FormField label="Your name" required>
                    <Input
                        value={name}
                        autoComplete="name"
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </FormField>

                <FormField
                    label="Password"
                    hint="At least eight characters."
                    required
                    validate={(value) =>
                        value.length > 0 && value.length < 8
                            ? 'At least eight characters.'
                            : undefined
                    }
                >
                    <Input
                        type="password"
                        value={password}
                        autoComplete="new-password"
                        onChange={(event) => {
                            setPassword(event.target.value)
                        }}
                    />
                </FormField>

                <FormField
                    label="Confirm password"
                    required
                    validate={(value) =>
                        value !== password
                            ? 'The passwords do not match.'
                            : undefined
                    }
                >
                    <Input
                        type="password"
                        value={confirm}
                        autoComplete="new-password"
                        onChange={(event) => {
                            setConfirm(event.target.value)
                        }}
                    />
                </FormField>

                {error !== null ? (
                    <p className="text-destructive text-sm" role="alert">
                        {error}
                    </p>
                ) : null}

                <Button
                    type="submit"
                    className="w-full"
                    disabled={accept.isPending}
                >
                    {accept.isPending ? 'Setting up…' : 'Set up my account'}
                </Button>
            </Form>
        </PublicShell>
    )
}
