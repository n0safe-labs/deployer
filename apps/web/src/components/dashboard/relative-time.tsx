'use client'

import { formatDateTime, toDate } from '@/lib/format/date'
import { formatRelative } from '@/lib/format/relative'

import { useNow } from './use-now'

/**
 * The one age renderer. Absolute UTC on the server and first paint (a relative
 * string would differ between server and browser and break hydration), relative
 * once mounted, and the absolute time stays in `title`. Ticks every 30 s.
 *
 * `formatRelative` carries the wording; this component only owns the clock and
 * the `<time>` element. Prefer it over calling the formatter during render.
 */
export function RelativeTime({
    value,
    fallback = '—',
    className,
}: {
    value: string | number | Date | null | undefined
    fallback?: string
    className?: string
}) {
    const now = useNow()
    const date = toDate(value)
    if (date === null) return <span className={className}>{fallback}</span>
    const absolute = formatDateTime(date)
    return (
        <time
            dateTime={date.toISOString()}
            title={absolute}
            className={className}
        >
            {now === 0 ? absolute : formatRelative(date, now)}
        </time>
    )
}
