'use client'

import { RefreshCw } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { IncidentVerification } from '@deployer/bff-contracts'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'

import { verificationDetail } from '../_utils/strip'

/**
 * The close block (`35 §4 #6`): recovery is a check, not a green badge.
 *
 * `verified` is only true when the server observed a running replica count and a
 * 2xx from the recorded URL. A successful deployment alone renders as
 * "serving not verified" with the reason, never as recovered.
 */
export function RecoveryBlock({
    state,
    last,
    live,
    verifying,
    onVerify,
}: {
    state: 'open' | 'resolved'
    /** The last probe the deployment recorded, if any. */
    last: IncidentVerification | null
    /** The verdict from this session's check, if one was run. */
    live: IncidentVerification | null
    verifying: boolean
    onVerify: () => void
}) {
    const shown = live ?? last
    const url = shown?.url?.url ?? null

    return (
        <section
            aria-labelledby="incident-recovery-heading"
            className="border-border/60 space-y-2 border-t pt-4"
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                    id="incident-recovery-heading"
                    className="text-sm font-medium"
                >
                    Recovery
                </h2>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={onVerify}
                    loading={verifying}
                >
                    <RefreshCw className="mr-1.5 size-4" aria-hidden />
                    Run recovery check
                </Button>
            </div>

            {state === 'open' ? (
                <p className="text-muted-foreground text-sm">
                    This incident is open, so there is no recovery verdict yet.
                </p>
            ) : null}

            {shown === null ? (
                <p className="text-muted-foreground text-sm">
                    {state === 'resolved'
                        ? 'This incident was closed without a recovery check. The deployment status alone is not evidence that the service is serving — run the check to confirm it now.'
                        : 'No recovery check is recorded. The deployment status alone is not evidence that the service is serving.'}
                </p>
            ) : (
                <div className="space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                        <Status
                            model="verification"
                            value={shown.verified ? 'verified' : 'failed'}
                            form="inline"
                        />
                        <span className="text-muted-foreground">
                            {verificationDetail(shown)}
                        </span>
                    </p>
                    <p className="text-muted-foreground text-xs">
                        {live === null ? 'Last recorded check ' : 'Checked '}
                        <Time
                            iso={shown.checkedAt}
                            className="font-mono tabular-nums"
                        />
                        {url === null ? null : (
                            <>
                                {' · '}
                                <span className="font-mono break-all">
                                    {url}
                                </span>
                            </>
                        )}
                    </p>
                </div>
            )}
        </section>
    )
}
