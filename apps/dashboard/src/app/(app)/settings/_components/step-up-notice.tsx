'use client'

import { Fingerprint } from 'lucide-react'

import type { SettingStepUp } from '@deployer/bff-contracts'
import { Button, InlineAlert, Time } from '@deployer/ui/dashboard'

import { useVerifyWithPasskey } from '@/domains/settings/hooks'

/**
 * Whether critical actions are unlocked, and the way to unlock them.
 *
 * `stepUp` is null when the server could not be asked: that is said, never drawn as "locked".
 * It is a read, not the gate: the service checks the proof again on every critical call.
 */
export function StepUpNotice({
    stepUp,
    action,
}: {
    stepUp: SettingStepUp | null
    /** What the proof is for, in the person's words: "deleting your account". */
    action: string
}) {
    const verify = useVerifyWithPasskey()

    if (stepUp === null) {
        return (
            <InlineAlert tone="warn" title="Passkey check not read">
                Whether {action} is unlocked could not be read. The service
                still asks for a passkey when you try.
            </InlineAlert>
        )
    }

    if (stepUp.critical) {
        return (
            <InlineAlert title="Unlocked">
                A passkey was verified, so {action} is unlocked until{' '}
                <Time value={stepUp.expiresAt} mode="absolute" />.
            </InlineAlert>
        )
    }

    return (
        <InlineAlert
            tone="warn"
            title="Passkey check needed"
            action={
                <Button
                    size="sm"
                    iconStart={<Fingerprint aria-hidden className="size-4" />}
                    loading={verify.pending}
                    onClick={() => {
                        verify.mutate()
                    }}
                >
                    Verify with a passkey
                </Button>
            }
        >
            {stepUp.steppedUp
                ? `A code from your authenticator app does not unlock ${action}: it needs a passkey.`
                : `${action.charAt(0).toUpperCase()}${action.slice(1)} needs a passkey verified in the last ${String(Math.round(stepUp.windowSeconds / 60))} minutes.`}
        </InlineAlert>
    )
}
