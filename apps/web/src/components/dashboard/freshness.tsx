'use client'

import { formatDateTime, formatTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'

import { useNow } from './use-now'

/**
 * Freshness and stream-reconnect state for a page that reads live data.
 *
 * Both pieces exist because "Live" on its own is a lie during a reconnect: the
 * screen keeps showing the last lines while the stream is down. Say when the
 * data was last updated, and say when a stream is reconnecting.
 */

export type StreamConnectionStatus =
    'connecting' | 'connected' | 'disconnected' | 'error'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** TanStack reports `0` before the first successful fetch — same as "no timestamp". */
function hasTimestamp(value: number | null | undefined): value is number {
    return typeof value === 'number' && value > 0
}

/** `"just now"`, `"12 s ago"`, `"3 min ago"`, `"2 h ago"`, `"4 d ago"`. */
export function formatTimeAgo(
    updatedAt: number | null | undefined,
    now: number
): string {
    if (!hasTimestamp(updatedAt)) return 'never'
    const diff = Math.max(0, now - updatedAt)
    if (diff < 5 * SECOND) return 'just now'
    if (diff < MINUTE) return `${String(Math.floor(diff / SECOND))} s ago`
    if (diff < HOUR) return `${String(Math.floor(diff / MINUTE))} min ago`
    if (diff < DAY) return `${String(Math.floor(diff / HOUR))} h ago`
    return `${String(Math.floor(diff / DAY))} d ago`
}

/** `"Updated 3 min ago"` / `"Not loaded yet"`. */
export function freshnessText(
    updatedAt: number | null | undefined,
    now: number
): string {
    return updatedAt === null || updatedAt === undefined || updatedAt <= 0
        ? 'Not loaded yet'
        : `Updated ${formatTimeAgo(updatedAt, now)}`
}

export type FreshnessTone = 'live' | 'stale' | 'idle'

/** Fresh inside the window, stale after it, idle before the first successful fetch. */
export function freshnessTone(
    updatedAt: number | null | undefined,
    now: number,
    staleAfterMs = 30 * SECOND
): FreshnessTone {
    if (!hasTimestamp(updatedAt)) return 'idle'
    return now - updatedAt <= staleAfterMs ? 'live' : 'stale'
}

const TONE_DOT: Record<FreshnessTone, string> = {
    live: 'bg-status-live',
    stale: 'bg-warning',
    idle: 'bg-status-idle',
}

/**
 * When did this pane last get data? renders from TanStack's `dataUpdatedAt`,
 * so it works on any query without adding polling of its own.
 */
export function Freshness({
    dataUpdatedAt,
    staleAfterMs = 30 * SECOND,
    className,
}: {
    dataUpdatedAt: number | null | undefined
    staleAfterMs?: number
    className?: string
}) {
    const now = useNow(5 * SECOND)
    const tone = freshnessTone(dataUpdatedAt, now, staleAfterMs)
    // Deliberately NOT a live region: the text changes every 5 s, so a
    // `role="status"` here re-announces "Updated 5 s ago" on a loop. Staleness
    // that matters is announced by the stream/reconnect banner instead.
    return (
        <span
            className={cn(
                'text-muted-foreground inline-flex items-center gap-1.5 text-xs',
                className
            )}
            title={
                hasTimestamp(dataUpdatedAt)
                    ? formatDateTime(dataUpdatedAt)
                    : undefined
            }
        >
            <span
                className={cn('size-1.5 rounded-full', TONE_DOT[tone])}
                aria-hidden
            />
            {freshnessText(dataUpdatedAt, now)}
        </span>
    )
}

/**
 * "Reconnecting… last line 12:04:11" while a live stream is down. Render it
 * only where the stream hook already exposes its status; it never opens one.
 */
export function StreamReconnectBanner({
    status,
    lastEventAt,
    lastError,
    className,
}: {
    status: StreamConnectionStatus
    lastEventAt?: string | number | null
    lastError?: string | null
    className?: string
}) {
    if (status === 'connected') return null
    return (
        <div
            role="status"
            className={cn(
                'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning',
                className
            )}
        >
            <span
                className="size-2 animate-pulse rounded-full bg-warning motion-reduce:animate-none"
                aria-hidden
            />
            <span className="font-medium">
                {status === 'connecting'
                    ? 'Connecting to the live stream…'
                    : 'Reconnecting…'}
            </span>
            {lastEventAt === null || lastEventAt === undefined ? null : (
                <span className="text-muted-foreground">
                    last line {formatTime(lastEventAt)}
                </span>
            )}
            {lastError ? (
                <span className="text-muted-foreground font-mono">
                    {lastError}
                </span>
            ) : null}
            <span className="text-muted-foreground">
                Lines already shown are kept.
            </span>
        </div>
    )
}
