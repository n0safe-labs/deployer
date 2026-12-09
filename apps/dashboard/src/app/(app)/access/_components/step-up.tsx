'use client'

import { useState } from 'react'

import { Button, InlineAlert, notify, Time } from '@deployer/ui/dashboard'

import { useStepUp } from '@/domains/access/hooks'
import { authClient } from '@/lib/auth'

/**
 * The passkey confirmation that critical actions need (changing a role, suspending someone,
 * deleting an account, writing a role).
 *
 * The identity service re-checks on every critical call; this only tells the person up front and
 * disables the actions it knows will be refused, so nothing is offered and then refused. The proof
 * is recorded against the session the passkey ceremony mints, which is why the page reloads after
 * it instead of patching state.
 *
 * `quiet` renders nothing while the actions are unlocked (the Overview shows that state itself).
 */
export function StepUpNotice({ quiet = false }: { quiet?: boolean }) {
    const state = useStepUp()
    const [verifying, setVerifying] = useState(false)

    const verify = async () => {
        setVerifying(true)
        try {
            const result = await authClient.signIn.passkey()
            if (result.error) {
                notify.failure('Confirm with a passkey', result.error.message)
                return
            }
            notify.success('Confirmed with a passkey')
            window.location.reload()
        } catch (error) {
            notify.failure('Confirm with a passkey', error)
        } finally {
            setVerifying(false)
        }
    }

    if (state.kind === 'unlocked') {
        if (quiet) return null
        return (
            <InlineAlert tone="info" title="Critical actions are unlocked">
                You confirmed with a passkey
                {state.expiresAt === null ? null : (
                    <>
                        . It counts until{' '}
                        <Time value={state.expiresAt} mode="absolute" />
                    </>
                )}
                .
            </InlineAlert>
        )
    }

    if (state.kind === 'unknown') {
        return (
            <InlineAlert tone="warn" title="Passkey confirmation not checked">
                Couldn’t read whether you confirmed with a passkey recently.
                Critical actions stay available; the server asks again if it
                needs the proof.
            </InlineAlert>
        )
    }

    return (
        <InlineAlert
            tone="warn"
            title="Confirm with a passkey to change access"
            action={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={verifying}
                    onClick={() => void verify()}
                >
                    Confirm with a passkey
                </Button>
            }
        >
            Changing roles, suspending or deleting people, setting passwords,
            ending sessions, editing roles, minting, rotating or revoking API
            keys and inviting a privileged role need a passkey confirmation from
            the last five minutes.{' '}
            {state.steppedUp
                ? 'A one-time code does not count: it can be phished in real time.'
                : 'Those actions are disabled until you confirm.'}
        </InlineAlert>
    )
}

/** True while the actions that need a passkey proof are known to be refused. */
export function useStepUpBlocked(): boolean {
    return useStepUp().kind === 'needed'
}
