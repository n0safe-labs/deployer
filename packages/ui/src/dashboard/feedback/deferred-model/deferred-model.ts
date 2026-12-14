/**
 * The pure half of the dashboard's loading contract: how long a read may stay
 * quiet before it may paint, and how a failed refetch labels the rows it left
 * on screen. Kept free of React so it runs in the Node test environment.
 */
import { toDate } from '../../lib/format/format'

/** How long a read may take before its pending indicator may paint. */
export const DEFERRED_BUSY_MS = 180

/** Whether a busy region may paint: only once the window has elapsed. */
export function shouldPaintDeferred(busy: boolean, waited: boolean): boolean {
    return busy && waited
}

/** A moment the stale marker understands: ISO string, epoch ms, `Date`, or nothing. */
export type StaleMoment = string | number | Date | null | undefined

const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
] as const

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** `12:41` today, `7 Dec, 12:41` this year, `8 Dec 2025, 12:41` older. UTC, like `Time`. */
function clock(date: Date, now: Date): string {
    const time = `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
    const sameDay =
        date.getUTCFullYear() === now.getUTCFullYear() &&
        date.getUTCMonth() === now.getUTCMonth() &&
        date.getUTCDate() === now.getUTCDate()
    if (sameDay) return time
    const day = `${String(date.getUTCDate())} ${MONTHS[date.getUTCMonth()] ?? '—'}`
    if (date.getUTCFullYear() === now.getUTCFullYear()) return `${day}, ${time}`
    return `${day} ${String(date.getUTCFullYear())}, ${time}`
}

/**
 * "Not updating since 12:41": the one-line label a table shows when a refetch
 * failed but the rows it already had are still on screen. `null` when there is
 * no real moment to name (nothing failed, or the value is unreadable), so the
 * marker can render nothing at all.
 *
 * Epoch `0` is the "never failed" sentinel TanStack Query keeps on a healthy
 * read, so it is treated as absent rather than as 1970.
 */
export function staleSinceLabel(
    since: StaleMoment,
    now: Date = new Date()
): string | null {
    if (typeof since === 'number' && since <= 0) return null
    const date = toDate(since)
    if (date === null) return null
    return `Not updating since ${clock(date, now)}`
}
