'use client'

import { Freshness } from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import { cn } from '@/lib/utils'

import {
    selectStreamStatus,
    type LiveQueryState,
} from '../_utils/history-state'

const TONE = {
    connecting: 'border-border bg-muted/40 text-muted-foreground',
    disconnected: 'border-warning-border bg-warning-bg text-warning',
    error: 'border-warning-border bg-warning-bg text-warning',
} as const

/**
 * The connection state of a live analytics read.
 *
 * A live query keeps its last value when the stream drops, so a card that only
 * renders the value looks healthy while it silently stops updating. This states
 * the connection and when the value last changed; it is not a live region that
 * re-announces the ageing timestamp.
 */
export function LiveStreamStatus({
    query,
    staleAfterMs,
}: {
    query: LiveQueryState
    /** How long a value may go unrefreshed before the stream counts as dropped. */
    staleAfterMs: number
}) {
    const now = useNow(5_000)
    const status = selectStreamStatus(query, { now, staleAfterMs })
    return (
        <div className="mt-3 space-y-1.5">
            {status === 'connected' ? null : (
                <p
                    role="status"
                    className={cn(
                        'rounded-md border px-2.5 py-1.5 text-xs',
                        TONE[status]
                    )}
                >
                    {status === 'connecting'
                        ? 'Connecting to the live stream…'
                        : status === 'error'
                          ? 'Live stream failed — the values below are the last ones received.'
                          : 'Live stream disconnected — the values below are the last ones received; it reconnects on its own.'}
                </p>
            )}
            <Freshness
                dataUpdatedAt={query.dataUpdatedAt}
                staleAfterMs={staleAfterMs}
            />
        </div>
    )
}
