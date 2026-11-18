'use client'

import { Fingerprint } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { useStepUpStatus } from '@/domains/account/hooks'
import { authClient } from '@/lib/auth'
import { formatAbsolute } from '@/lib/format/time'

/**
 * "Confirm it's you" as one row, not a card.
 *
 * Critical actions (changing a role, banning an account, impersonating a user)
 * ask for a passkey proof inside the last five minutes. The proof is verified
 * in place and the row re-reads its own status: a full page reload would throw
 * away whatever the operator was editing.
 */
export function StepUpRow() {
    const [verifying, setVerifying] = useState(false)
    const status = useStepUpStatus()
    const open = status.data?.critical === true
    const expiresLabel =
        status.data?.expiresAt === null || status.data?.expiresAt === undefined
            ? null
            : formatAbsolute(status.data.expiresAt)

    const verify = async () => {
        setVerifying(true)
        try {
            const result = await authClient.signIn.passkey()
            if (result.error) {
                toast.error(
                    result.error.message ??
                        'The passkey ceremony did not complete'
                )
                return
            }
            toast.success(
                'Confirmed. Critical actions are unlocked for five minutes.'
            )
            await status.reload()
        } catch (error) {
            toast.error(
                error instanceof Error
                    ? error.message
                    : 'The passkey ceremony did not complete'
            )
        } finally {
            setVerifying(false)
        }
    }

    return (
        <div className="border-border/60 flex flex-wrap items-center gap-x-3 gap-y-2 border-y px-1 py-3">
            <Fingerprint
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden
            />
            <p className="min-w-0 flex-1 text-sm">
                {status.isLoading ? (
                    <span className="text-muted-foreground">
                        Checking this session…
                    </span>
                ) : open && expiresLabel !== null ? (
                    <span>
                        Verified — critical actions are unlocked until{' '}
                        <span className="font-mono text-xs">
                            {expiresLabel}
                        </span>
                        .
                    </span>
                ) : status.data?.steppedUp === true ? (
                    <span>
                        A TOTP code was used. It is not phishing-resistant, so
                        critical actions still need a passkey.
                    </span>
                ) : (
                    <span className="text-muted-foreground">
                        Not verified in the last five minutes. Critical actions
                        ask for a passkey.
                    </span>
                )}
            </p>
            <Badge variant={open ? 'default' : 'secondary'}>
                {open ? 'stepped up' : 'passkey required'}
            </Badge>
            <Button
                size="sm"
                variant="outline"
                onClick={() => void verify()}
                disabled={verifying}
            >
                {verifying
                    ? 'Waiting for your passkey…'
                    : open
                      ? 'Verify again'
                      : 'Verify with a passkey'}
            </Button>
        </div>
    )
}
