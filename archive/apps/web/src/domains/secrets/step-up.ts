'use client'

import { useCallback, useState } from 'react'

import { useStepUpStatus } from '@/domains/account/hooks'
import { authClient } from '@/lib/auth'

/**
 * The step-up gate a revealed credential must pass (`AUTH-062`, secret UX §3
 * rule 6: "reveal needs re-auth or capability").
 *
 * The proof is a passkey ceremony, the same one the security page runs: a
 * password prompt and a confirm dialog are not step-ups. The ceremony happens
 * in place — the caller keeps whatever it was doing — and the status is re-read
 * afterwards, because the server, not this hook, answers whether the window is
 * open on the next critical call.
 *
 * Missing passkey support is a refusal, not an unmask: the caller copies the
 * value, or reads it after verifying somewhere else.
 */
export type StepUpResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: string }

export interface SecretStepUp {
    /** A passkey proof inside the window: a stored value may be shown. */
    readonly open: boolean
    /** A TOTP proof exists but is not phishing-resistant, so it unlocks nothing. */
    readonly totpOnly: boolean
    readonly pending: boolean
    readonly isLoading: boolean
    /** When the window closes, for the countdown. `null` when nothing was proved. */
    readonly expiresAt: Date | null
    /** Runs the passkey ceremony in place and re-reads the status. */
    readonly verify: () => Promise<StepUpResult>
}

function reasonOf(error: unknown): string {
    return error instanceof Error && error.message !== ''
        ? error.message
        : 'The passkey ceremony did not complete.'
}

export function useSecretStepUp(): SecretStepUp {
    const status = useStepUpStatus()
    const [pending, setPending] = useState(false)
    const { reload } = status

    const verify = useCallback(async (): Promise<StepUpResult> => {
        setPending(true)
        try {
            const result = await authClient.signIn.passkey()
            if (result.error) {
                return {
                    ok: false,
                    reason:
                        result.error.message ??
                        'The passkey ceremony did not complete.',
                }
            }
            await reload()
            return { ok: true }
        } catch (error) {
            return { ok: false, reason: reasonOf(error) }
        } finally {
            setPending(false)
        }
    }, [reload])

    return {
        open: status.data?.critical ?? false,
        totpOnly: (status.data?.steppedUp ?? false) && !(status.data?.critical ?? false),
        pending,
        isLoading: status.isLoading,
        expiresAt: status.data?.expiresAt ?? null,
        verify,
    }
}
