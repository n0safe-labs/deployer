'use client'

import { formatDistanceStrict } from 'date-fns'
import { useSyncExternalStore } from 'react'

import { formatUtc, PLACEHOLDER, toDate } from '../../lib/format/format'

/**
 * One shared 30 second ticker for every `<Time>` on the page, so relative times stay fresh
 * without a timer per row. `useSyncExternalStore` needs a stable snapshot between ticks: the
 * 30 second bucket number.
 */
const TICK_MS = 30_000
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    timer ??= setInterval(() => {
        for (const notify of listeners) notify()
    }, TICK_MS)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && timer !== undefined) {
            clearInterval(timer)
            timer = undefined
        }
    }
}

function bucket(): number {
    return Math.floor(Date.now() / TICK_MS)
}

/** "4 minutes ago" / "in 2 hours". Pure and exported for tests and for non-React use. */
export function formatRelative(date: Date, now: Date = new Date()): string {
    return formatDistanceStrict(date, now, { addSuffix: true })
}

/**
 * A moment. `relative` (default) shows "4 minutes ago" in the row; `absolute` shows the UTC
 * timestamp. Either way the OTHER form is in the tooltip, and `dateTime` carries the ISO value.
 * Unreadable or missing input shows an em dash, never "Invalid date".
 *
 * ```tsx
 * <Time value={release.createdAt} />
 * ```
 */
export function Time({
    value,
    mode = 'relative',
    className,
}: {
    value: string | number | Date | null | undefined
    mode?: 'relative' | 'absolute'
    className?: string
}) {
    // Re-render on the shared tick; the value itself is unused.
    useSyncExternalStore(subscribe, bucket, bucket)
    const date = toDate(value)
    if (date === null) return <span className={className}>{PLACEHOLDER}</span>
    const absolute = formatUtc(date)
    const relative = formatRelative(date)
    return (
        <time
            dateTime={date.toISOString()}
            title={mode === 'relative' ? absolute : relative}
            // Never break "17 seconds ago" across two lines inside a narrow table cell.
            className={['whitespace-nowrap', className]
                .filter(Boolean)
                .join(' ')}
            suppressHydrationWarning
        >
            {mode === 'relative' ? relative : absolute}
        </time>
    )
}
