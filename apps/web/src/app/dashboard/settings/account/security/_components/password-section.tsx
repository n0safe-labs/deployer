'use client'

import { KeyRound } from 'lucide-react'
import { useState, type SyntheticEvent } from 'react'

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
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import { FormField } from '@/components/forms'
import { authClient } from '@/lib/auth'
import { AuthDashboardSettingsAccountSessions } from '@/routes'

/** Same floor the sign-up and reset flows enforce. */
const MIN_LENGTH = 8

/**
 * Rotate the account password.
 *
 * The session choice is explicit and defaults to the safe answer: a password
 * change is what an operator does after a suspected compromise, so other
 * devices are signed out unless they say otherwise. The description states the
 * default, so the checkbox is confirmation, not discovery.
 */
export function PasswordSection() {
    const [current, setCurrent] = useState('')
    const [next, setNext] = useState('')
    const [confirm, setConfirm] = useState('')
    const [revokeOthers, setRevokeOthers] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [changed, setChanged] = useState(false)

    const incomplete = current === '' || next === '' || confirm === ''
    const canSubmit = !busy && !incomplete && next.length >= MIN_LENGTH && next === confirm

    const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        if (!canSubmit) return
        setBusy(true)
        setError(null)
        setChanged(false)
        try {
            const result = await authClient.changePassword({
                currentPassword: current,
                newPassword: next,
                revokeOtherSessions: revokeOthers,
            })
            if (result.error) {
                setError(
                    result.error.message ?? 'The password could not be changed'
                )
                return
            }
            setCurrent('')
            setNext('')
            setConfirm('')
            setChanged(true)
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : 'The password could not be changed'
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <KeyRound className="size-4" aria-hidden />
                    Password
                </CardTitle>
                <CardDescription>
                    Change the password you sign in with. Other devices are
                    signed out by default — untick the box to keep them.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    onSubmit={(event) => void submit(event)}
                    className="space-y-4"
                >
                    <div className="grid gap-4 sm:grid-cols-3">
                        <FormField
                            label="Current password"
                            id="current-password"
                        >
                            <Input
                                id="current-password"
                                type="password"
                                autoComplete="current-password"
                                value={current}
                                onChange={(event) => {
                                    setCurrent(event.target.value)
                                }}
                            />
                        </FormField>
                        <FormField
                            label="New password"
                            id="new-password"
                            hint={`At least ${String(MIN_LENGTH)} characters.`}
                        >
                            <Input
                                id="new-password"
                                type="password"
                                autoComplete="new-password"
                                value={next}
                                onChange={(event) => {
                                    setNext(event.target.value)
                                }}
                            />
                        </FormField>
                        <FormField
                            label="Confirm new password"
                            id="confirm-password"
                            error={
                                confirm.length > 0 && next !== confirm
                                    ? 'Passwords do not match.'
                                    : undefined
                            }
                        >
                            <Input
                                id="confirm-password"
                                type="password"
                                autoComplete="new-password"
                                value={confirm}
                                onChange={(event) => {
                                    setConfirm(event.target.value)
                                }}
                            />
                        </FormField>
                    </div>

                    <div className="flex items-start gap-2">
                        <input
                            id="revoke-other-sessions"
                            type="checkbox"
                            checked={revokeOthers}
                            className="mt-1 size-4"
                            onChange={(event) => {
                                setRevokeOthers(event.target.checked)
                            }}
                        />
                        <div className="space-y-0.5">
                            <Label htmlFor="revoke-other-sessions">
                                Also sign out other devices
                            </Label>
                            <p className="text-muted-foreground text-xs">
                                On by default. Devices are listed under{' '}
                                <AuthDashboardSettingsAccountSessions.Link className="underline underline-offset-2">
                                    Sessions &amp; tokens
                                </AuthDashboardSettingsAccountSessions.Link>
                                .
                            </p>
                        </div>
                    </div>

                    {error !== null ? (
                        <p className="text-destructive text-sm" role="alert">
                            {error}
                        </p>
                    ) : null}

                    {changed ? (
                        <Alert>
                            <AlertTitle>Password changed</AlertTitle>
                            <AlertDescription>
                                Use the new password the next time you sign in.
                                {revokeOthers
                                    ? ' Other devices have been signed out.'
                                    : ' Other devices are still signed in.'}
                            </AlertDescription>
                        </Alert>
                    ) : null}

                    <Button type="submit" disabled={!canSubmit}>
                        {busy ? 'Changing…' : 'Change password'}
                    </Button>
                </form>
            </CardContent>
        </Card>
    )
}
