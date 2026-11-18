'use client'

import { useCallback, useSyncExternalStore } from 'react'

import { toDate } from '@/lib/format/date'
import {
    formatAbsolute,
    formatRelative,
    now,
    TICK_MS,
    type TimeInput,
} from '@/lib/format/time'

/**
 * The last tick, shared by every `<Time>` on the page. A snapshot has to be a
 * stable value between notifications, so it cannot be `now()` itself.
 */
let tick = 0

export type TimeProps = {
    /** ISO string, epoch ms or `Date`. */
    iso: TimeInput
    fallback?: string
    className?: string
    /** Re-render cadence. One tick per instance, like `useNow`. */
    intervalMs?: number
}

/**
 * The one time renderer: relative row text, absolute UTC in `title`, ISO in
 * `dateTime`.
 *
 * The server and the first client render print the absolute time (the snapshot
 * starts at 0), so hydration matches; the relative form replaces it once mounted
 * and keeps ageing on a 30 s tick — a countdown or an age never freezes. The
 * clock is read in the subscription, never during render, which is also why the
 * injected `setNow` in `lib/format/time` controls it in tests.
 */
export function Time({
    iso,
    fallback = '—',
    className,
    intervalMs = TICK_MS,
}: TimeProps) {
    const subscribe = useCallback(
        (notify: () => void) => {
            tick = now()
            const id = window.setInterval(() => {
                tick = now()
                notify()
            }, intervalMs)
            return () => window.clearInterval(id)
        },
        [intervalMs]
    )
    const at = useSyncExternalStore(
        subscribe,
        () => tick,
        () => 0
    )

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

/**
 * @deprecated Use `<Time iso>`. Kept only until the call sites migrate; it is a
 * thin alias so a future expiry cannot fall back to the past-only formatter.
 */
export function RelativeTime({
    value,
    ...props
}: { value: TimeInput } & Omit<TimeProps, 'iso'>) {
    return <Time iso={value} {...props} />
}
