'use client'

import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import redirect from '@/actions/redirect'
import { Form, FormField } from '@/components/forms'
import { authClient } from '@/lib/auth'
import { AuthSignin } from '@/routes'

import { AuthAlert } from '../_components/auth-alert'
import { AuthDoor } from '../_components/auth-door'
import {
    getPostSignInTarget,
    useRequestedReturnTarget,
} from '../_utils/url'

/**
 * A six-digit authenticator code, or a backup code.
 *
 * The verifier already knows the difference, so the operator does not have to
 * find a mode switch after failing: shape decides. Digits and spaces only, six
 * of them, is a TOTP; anything else is a backup code.
 */
export function isTotpCode(input: string): boolean {
    const compact = input.replace(/[\s-]/g, '')
    return /^\d{6}$/.test(compact)
}

/**
 * `/auth/challenge` — prove the second factor.
 *
 * This used to be local `useState` inside the sign-in page, so a refresh
 * returned to the password form with a half-authenticated cookie still set.
 * Better Auth keeps the pending state in a short-lived cookie; this route is
 * only a view over it, and it carries `returnTo` so the operator lands where
 * they were going.
 */
export default function ChallengePage() {
    const [code, setCode] = React.useState('')
    const [trustDevice, setTrustDevice] = React.useState(false)
    const [pending, setPending] = React.useState(false)
    const [alert, setAlert] = React.useState<string | null>(null)

    // Derived from the URL after hydration, so the server and the first client
    // pass render the same door.
    const returnTo = useRequestedReturnTarget()

    const totp = isTotpCode(code)

    const submit = async () => {
        const value = code.trim()
        if (value === '') return
        setAlert(null)
        setPending(true)
        try {
            const result = totp
                ? await authClient.twoFactor.verifyTotp({
                      code: value.replace(/[\s-]/g, ''),
                      trustDevice,
                  })
                : await authClient.twoFactor.verifyBackupCode({ code: value })

            if (result.error) {
                setAlert(result.error.code ?? 'UNKNOWN')
                return
            }
            await redirect(getPostSignInTarget())
        } catch {
            setAlert('NETWORK')
        } finally {
            setPending(false)
        }
    }

    return (
        <AuthDoor
            eyebrow="Second factor"
            title="Enter your code"
            description="This account needs a second proof before the session starts."
            footer={
                <p>
                    <AuthSignin.Link
                        search={{ returnTo }}
                        className="text-foreground underline-offset-2 hover:underline"
                    >
                        Use a different account
                    </AuthSignin.Link>
                </p>
            }
        >
            <Form
                onSubmit={() => void submit()}
                pending={pending}
                className="space-y-5"
            >
                <FormField
                    label={totp ? 'Authenticator code' : 'Backup or authenticator code'}
                    required
                    hint="Six digits from the authenticator app, or one of the backup codes you saved."
                >
                    <Input
                        autoFocus
                        autoComplete="one-time-code"
                        inputMode={totp ? 'numeric' : 'text'}
                        className="h-11 font-mono"
                        value={code}
                        onChange={(event) => {
                            setCode(event.target.value)
                        }}
                    />
                </FormField>

                {totp ? (
                    <label className="flex items-center gap-2 text-[13px]">
                        <Checkbox
                            checked={trustDevice}
                            onCheckedChange={(checked) => {
                                setTrustDevice(checked === true)
                            }}
                        />
                        Trust this device for 30 days
                    </label>
                ) : null}

                <AuthAlert code={alert} />

                <Button
                    type="submit"
                    className="h-12 w-full text-base"
                    disabled={pending || code.trim() === ''}
                >
                    {pending ? 'Checking…' : 'Verify'}
                </Button>
            </Form>
        </AuthDoor>
    )
}
