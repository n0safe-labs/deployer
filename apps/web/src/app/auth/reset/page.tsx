'use client'

import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { Form, FormField } from '@/components/forms'
import { authClient } from '@/lib/auth'
import { AuthSignin } from '@/routes'

import { AuthAlert } from '../_components/auth-alert'
import { AuthDoor } from '../_components/auth-door'
import { PasswordInput } from '../_components/password-input'
import { useLinkToken } from '../_utils/link-token'
import { clearUrlSearchParam, useUrlError } from '../_utils/url'
import {
    confirmProblem,
    emailProblem,
    newPasswordProblem,
} from '../_utils/validate'

type View = 'password' | 'request' | 'sent' | 'done'

/**
 * `/auth/reset` — one job, two states (AUTH §2).
 *
 * No token: ask for the address and request a link. Token: set a new password.
 * They were two routes (`forgot-password` + `reset-password`) doing the same
 * job in two places.
 *
 * No view claims an email was delivered: the web app cannot resolve whether
 * this deployment has a mail transport, so the copy is conditional instead of
 * promising an inbox that may not receive anything.
 */
export default function ResetPage() {
    const link = useLinkToken()
    const [view, setView] = React.useState<View>('password')
    const [email, setEmail] = React.useState('')
    const [password, setPassword] = React.useState('')
    const [confirm, setConfirm] = React.useState('')
    const [pending, setPending] = React.useState(false)
    const [alert, setAlert] = React.useState<string | null>(null)

    // An expired link lands here as `?error=INVALID_TOKEN` (Better Auth's
    // callback redirect). Derived from the URL; any interaction clears it.
    const urlError = useUrlError()
    const shownAlert = alert ?? urlError

    const clearError = () => {
        setAlert(null)
        clearUrlSearchParam('error')
    }

    const requestLink = async () => {
        if (emailProblem(email) !== null) return
        clearError()
        setPending(true)
        try {
            const result = await authClient.requestPasswordReset({
                email: email.trim(),
                redirectTo: '/auth/reset',
            })
            if (result.error) {
                setAlert(result.error.code ?? 'UNKNOWN')
                return
            }
            setView('sent')
        } catch {
            setAlert('NETWORK')
        } finally {
            setPending(false)
        }
    }

    const setNewPassword = async (token: string) => {
        if (
            newPasswordProblem(password) !== null ||
            confirmProblem(password, confirm) !== null
        ) {
            return
        }
        clearError()
        setPending(true)
        try {
            const result = await authClient.resetPassword({
                newPassword: password,
                token,
            })
            if (result.error) {
                setAlert(result.error.code ?? 'UNKNOWN')
                return
            }
            setView('done')
        } catch {
            setAlert('NETWORK')
        } finally {
            setPending(false)
        }
    }

    const signInFooter = (
        <p>
            <AuthSignin.Link className="text-foreground underline-offset-2 hover:underline">
                Back to sign in
            </AuthSignin.Link>
        </p>
    )

    if (link.state === 'checking') {
        return (
            <AuthDoor
                eyebrow="Reset"
                title="Checking the link…"
                description="One moment."
                footer={signInFooter}
            >
                <p className="text-muted-foreground text-sm" aria-busy="true">
                    Reading the reset link.
                </p>
            </AuthDoor>
        )
    }

    // A token sets the password unless the operator asked to start over.
    if (view === 'done') {
        return (
            <AuthDoor
                eyebrow="Reset"
                title="Password changed"
                description="The new password is active on every device. Sessions that were signed in before are unchanged."
                footer={signInFooter}
            >
                <Button asChild className="h-12 w-full text-base">
                    <AuthSignin.Link>Sign in</AuthSignin.Link>
                </Button>
            </AuthDoor>
        )
    }

    if (view === 'sent') {
        return (
            <AuthDoor
                eyebrow="Reset"
                title="Request received"
                description="If an account exists for that address and this server has a mail transport, a reset link is on its way."
                footer={signInFooter}
            >
                <p role="status" className="text-muted-foreground text-sm">
                    Without a mail transport, an administrator must issue a
                    temporary password instead.
                </p>
                <Button
                    type="button"
                    variant="outline"
                    className="h-12 w-full"
                    onClick={() => {
                        setView('request')
                    }}
                >
                    Use a different address
                </Button>
            </AuthDoor>
        )
    }

    if (link.state === 'token' && view === 'password') {
        return (
            <AuthDoor
                eyebrow="Reset"
                title="Set a new password"
                description="Choose a password of at least 8 characters. This link stops working once it succeeds."
                footer={signInFooter}
            >
                <Form
                    onSubmit={() => void setNewPassword(link.token)}
                    pending={pending}
                    className="space-y-5"
                >
                    <FormField
                        label="New password"
                        required
                        hint="At least 8 characters."
                        validate={newPasswordProblem}
                    >
                        <PasswordInput
                            autoComplete="new-password"
                            className="h-11"
                            value={password}
                            onChange={(event) => {
                                setPassword(event.target.value)
                            }}
                        />
                    </FormField>

                    <FormField
                        label="Confirm new password"
                        required
                        validate={(value) =>
                            confirmProblem(password, value)
                        }
                    >
                        <PasswordInput
                            autoComplete="new-password"
                            className="h-11"
                            value={confirm}
                            onChange={(event) => {
                                setConfirm(event.target.value)
                            }}
                        />
                    </FormField>

                    <AuthAlert code={shownAlert} />

                    <Button
                        type="submit"
                        className="h-12 w-full text-base"
                        disabled={pending}
                    >
                        {pending ? 'Saving…' : 'Set password'}
                    </Button>

                    {shownAlert !== null ? (
                        <Button
                            type="button"
                            variant="ghost"
                            className="w-full"
                            onClick={() => {
                                clearError()
                                setView('request')
                            }}
                        >
                            Request a new link
                        </Button>
                    ) : null}
                </Form>
            </AuthDoor>
        )
    }

    return (
        <AuthDoor
            eyebrow="Reset"
            title="Reset your password"
            description="Request a reset link for the address on the account."
            footer={signInFooter}
        >
            <Form
                onSubmit={() => void requestLink()}
                pending={pending}
                className="space-y-5"
            >
                <FormField
                    label="Email address"
                    required
                    validate={(value) =>
                        value === ''
                            ? 'Enter your email address.'
                            : emailProblem(value)
                    }
                >
                    <Input
                        type="email"
                        autoComplete="email"
                        autoFocus
                        placeholder="you@example.com"
                        className="h-11"
                        value={email}
                        onChange={(event) => {
                            setEmail(event.target.value)
                        }}
                    />
                </FormField>

                <AuthAlert code={shownAlert} />

                <Button
                    type="submit"
                    className="h-12 w-full text-base"
                    disabled={pending}
                >
                    {pending ? 'Sending request…' : 'Request reset link'}
                </Button>
            </Form>
        </AuthDoor>
    )
}
