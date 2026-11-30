'use client'

import { toDate } from '@/lib/format/date'
import {
    formatAbsolute,
    formatRelative,
    TICK_MS,
    type TimeInput,
} from '@/lib/format/time'

import { useNow } from './use-now'

export interface TimeProps {
    /** ISO string, epoch ms or `Date`. */
    iso: TimeInput
    fallback?: string
    className?: string
    /** Re-render cadence. Defaults to the console's 30 s tick. */
    intervalMs?: number
}

/**
 * The one time renderer: relative row text, absolute UTC in `title`, ISO in
 * `dateTime`.
 *
 * The server and the first client render print the absolute time (the clock
 * snapshot starts at 0), so hydration matches; the relative form replaces it
 * once mounted and keeps ageing on the shared tick — a countdown or an age never
 * freezes. The clock is read in the subscription, never during render, which is
 * also why the injected `setNow` in `lib/format/time` controls it in tests.
 */
export function Time({
    iso,
    fallback = '—',
    className,
    intervalMs = TICK_MS,
}: TimeProps) {
    const at = useNow(intervalMs)
    const date = toDate(iso)
    if (date === null) return <span className={className}>{fallback}</span>

    const absolute = formatAbsolute(date)
    return (
        <time
            dateTime={date.toISOString()}
            title={absolute}
            className={className}
        >
            {at === 0 ? absolute : formatRelative(date, at)}
        </time>
    )
}
