'use client'

import { Button, InlineAlert } from '@deployer/ui/dashboard'

import { useStopImpersonating } from '@/domains/settings/hooks'
import type { ImpersonationState } from '@/domains/settings/impersonation'

/**
 * The read-only notice for an impersonated session.
 *
 * The server refuses credential writes through `impersonation-write-guard.ts`. This
 * banner explains that boundary and offers the one control the UI can complete:
 * stop impersonating. Enabling writes is an auth-server step-up bound to this
 * session; this screen cannot perform that ceremony.
 */
export function ImpersonationBanner({
    state,
    accountName,
    accountEmail,
}: {
    state: ImpersonationState
    accountName: string | null
    accountEmail: string | null
}) {
    const stop = useStopImpersonating()

    if (!state.impersonating) return null

    const who = accountName ?? accountEmail ?? 'another account'
    const address =
        accountName !== null && accountEmail !== null
            ? ` (${accountEmail})`
            : ''

    return (
        <InlineAlert
            tone={state.readOnly ? 'warn' : 'info'}
            title={
                state.readOnly
                    ? `You are impersonating ${who}${address}`
                    : `Writes are enabled while impersonating ${who}${address}`
            }
            action={
                <Button
                    size="sm"
                    variant="danger"
                    loading={stop.pending}
                    onClick={() => {
                        stop.mutate()
                    }}
                >
                    Stop impersonating
                </Button>
            }
        >
            {state.readOnly ? (
                <>
                    This session is read-only: credential and data controls are
                    disabled, and the auth server refuses those writes. Writes
                    can only be enabled by a step-up bound to this session; this
                    screen cannot perform that ceremony.
                </>
            ) : (
                <>
                    The server accepted a step-up for this session, so the
                    controls below can write to this account. Stopping
                    impersonation ends the permission with the session.
                </>
            )}
        </InlineAlert>
    )
}
