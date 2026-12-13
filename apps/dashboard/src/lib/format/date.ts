/**
 * Absolute dates pinned to `en-US` + UTC, so a timestamp reads identically on
 * the server and in the browser (no hydration mismatch from locale or zone).
 * Absent or unparseable input renders as `—`.
 *
 * `formatClock` is the fixed-width `HH:MM:SS` form for tabular displays;
 * the other forms carry an explicit `UTC` suffix where a time is shown.
 */

export type DateTimeInput = Date | string | number | null | undefined

const FALLBACK = '—'

function toDate(value: DateTimeInput): Date | undefined {
    if (value === null || value === undefined) return undefined
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date
}

function formatWith(
    value: DateTimeInput,
    options: Intl.DateTimeFormatOptions
): string | undefined {
    const date = toDate(value)
    if (!date) return undefined
    return new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        ...options,
    }).format(date)
}

/** e.g. `Sep 14, 2026` */
export function formatDate(value: DateTimeInput): string {
    return (
        formatWith(value, {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
        }) ?? FALLBACK
    )
}

/** e.g. `14:30 UTC` */
export function formatTime(value: DateTimeInput): string {
    const formatted = formatWith(value, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    })
    return formatted === undefined ? FALLBACK : `${formatted} UTC`
}

/**
 * e.g. `Sep 14, 2026, 14:30 UTC`
 *
 * Composed from the separate date/time forms rather than one combined
 * `Intl.DateTimeFormat`, whose date/time separator varies by ICU version.
 * `formatTime` already supplies the `UTC` suffix.
 */
export function formatDateTime(value: DateTimeInput): string {
    if (!toDate(value)) return FALLBACK
    return `${formatDate(value)}, ${formatTime(value)}`
}

/** Fixed-width 24-hour clock, e.g. `14:30:05` (always 8 chars when valid). */
export function formatClock(value: DateTimeInput): string {
    return (
        formatWith(value, {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        }) ?? FALLBACK
    )
}
