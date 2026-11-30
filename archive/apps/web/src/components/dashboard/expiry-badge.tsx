'use client'

import { toDate } from '@/lib/format/date'
import { formatAbsolute, formatRelative } from '@/lib/format/time'
import { cn } from '@/lib/utils'

import { useNow } from './use-now'

/**
 * One deadline renderer: `expires in 12 min`, greying to `expired` at zero,
 * with the absolute UTC string in `title`.
 *
 * The clock is read through `useNow`, never `Date.now()` in render, so the
 * countdown ticks instead of freezing at whatever the first paint saw. Until
 * the clock is available (server render, first client render) the absolute time
 * is shown, which is also what keeps hydration identical.
 */
export function ExpiryBadge({
    at,
    fallback = '—',
    className,
}: {
    /** ISO string, epoch ms or `Date`. */
    at: string | number | Date | null | undefined
    fallback?: string
    className?: string
}) {
    const current = useNow()
    const date = toDate(at)
    if (date === null) return <span className={className}>{fallback}</span>

    const expired = current !== 0 && date.getTime() <= current
    return (
        <time
            dateTime={date.toISOString()}
            title={formatAbsolute(date)}
            className={cn(
                'tabular-nums',
                expired && 'text-muted-foreground',
                className
            )}
        >
            {current === 0
                ? formatAbsolute(date)
                : expired
                  ? 'expired'
                  : `expires ${formatRelative(date, current)}`}
        </time>
    )
}
