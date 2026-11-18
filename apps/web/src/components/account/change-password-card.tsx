'use client'

import { CheckCircle, KeyRound } from 'lucide-react'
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

import { authClient } from '@/lib/auth'

/** Same floor the sign-up and reset flows enforce. */
const MIN_LENGTH = 8

/**
 * Rotate the account password (`F2`).
 *
 * Better Auth's `changePassword` is the same endpoint the sign-in screen
 * already trusts; nothing here bypasses it. All three values are
 * `type="password"` because the form is one shoulder-surf away from a screen
 * share. Other devices keep their sessions on purpose — "Devices with access"
 * is where those are revoked, and a password change should not silently sign
 * out a colleague's browser mid-deploy.
 */
export function ChangePasswordCard() {
    const [current, setCurrent] = useState('')
    const [next, setNext] = useState('')
    const [confirm, setConfirm] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [changed, setChanged] = useState(false)

    const tooShort = next.length > 0 && next.length < MIN_LENGTH
    const mismatch = confirm.length > 0 && next !== confirm
    const incomplete = current === '' || next === '' || confirm === ''
    const canSubmit = !busy && !incomplete && !tooShort && !mismatch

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
                revokeOtherSessions: false,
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
                    <KeyRound aria-hidden className="size-4" />
                    Password
                </CardTitle>
                <CardDescription>
                    Change the password you use to sign in. Other devices stay
                    signed in; revoke them under Devices with access.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    onSubmit={(event) => void submit(event)}
                    className="space-y-4"
                >
                    <div className="grid gap-4 sm:grid-cols-3">
                        <div className="space-y-2">
                            <Label htmlFor="current-password">
                                Current password
                            </Label>
                            <Input
                                id="current-password"
                                type="password"
                                autoComplete="current-password"
                                value={current}
                                onChange={(event) => {
                                    setCurrent(event.target.value)
                                }}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="new-password">New password</Label>
                            <Input
                                id="new-password"
                                type="password"
                                autoComplete="new-password"
                                aria-invalid={tooShort ? true : undefined}
                                aria-describedby={
                                    tooShort ? 'new-password-hint' : undefined
                                }
                                value={next}
                                onChange={(event) => {
                                    setNext(event.target.value)
                                }}
                            />
                            <p
                                id="new-password-hint"
                                className={
                                    tooShort
                                        ? 'text-destructive text-xs'
                                        : 'text-muted-foreground text-xs'
                                }
                            >
                                At least {MIN_LENGTH} characters.
                            </p>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="confirm-password">
                                Confirm new password
                            </Label>
                            <Input
                                id="confirm-password"
                                type="password"
                                autoComplete="new-password"
                                aria-invalid={mismatch ? true : undefined}
                                aria-describedby={
                                    mismatch
                                        ? 'confirm-password-hint'
                                        : undefined
                                }
                                value={confirm}
                                onChange={(event) => {
                                    setConfirm(event.target.value)
                                }}
                            />
                            {mismatch ? (
                                <p
                                    id="confirm-password-hint"
                                    className="text-destructive text-xs"
                                    role="alert"
                                >
                                    Passwords do not match.
                                </p>
                            ) : null}
                        </div>
                    </div>

                    {error !== null ? (
                        <p className="text-destructive text-sm" role="alert">
                            {error}
                        </p>
                    ) : null}

                    {changed && incomplete ? (
                        <Alert>
                            <CheckCircle aria-hidden className="size-4" />
                            <AlertTitle>Password changed</AlertTitle>
                            <AlertDescription>
                                Use the new password the next time you sign in.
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
