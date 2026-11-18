/**
 * Pure formatting helpers for the Node engine pages (sizes, relative times, ids).
 * Deterministic on purpose: no locale/timezone lookups, so server and client agree.
 */

import { formatBytes } from '@/lib/format/bytes'
import { formatDurationSeconds as formatDuration } from '@/lib/format/duration'

export { formatBytes }

const RELATIVE_UNITS: readonly (readonly [number, string])[] = [
    [1, 's'],
    [60, 'min'],
    [3600, 'h'],
    [86400, 'd'],
    [86400 * 30, 'mo'],
    [86400 * 365, 'y'],
]

/**
 * `"3 min ago"` / `"in 2 h"`. `now` is injectable for tests and for rendering a
 * stable value during a single pass. Returns `fallback` when the input is unparseable.
 */
export function formatRelativeTime(
    value: string | number | Date | null | undefined,
    now: number = Date.now(),
    fallback = '—'
): string {
    if (value === null || value === undefined || value === '') return fallback
    const time =
        value instanceof Date ? value.getTime() : new Date(value).getTime()
    if (Number.isNaN(time)) return fallback
    const deltaSeconds = Math.round((now - time) / 1000)
    const seconds = Math.abs(deltaSeconds)
    if (seconds < 5) return 'just now'
    let chosen: readonly [number, string] = [1, 's']
    for (const unit of RELATIVE_UNITS) {
        if (seconds >= unit[0]) chosen = unit
    }
    const text = `${String(Math.floor(seconds / chosen[0]))} ${chosen[1]}`
    return deltaSeconds < 0 ? `in ${text}` : `${text} ago`
}

/** First `length` characters of an id, dropping a `sha256:` prefix. */
export function shortId(id: string | null | undefined, length = 12): string {
    if (!id) return '—'
    const bare = id.startsWith('sha256:') ? id.slice(7) : id
    return bare.slice(0, length)
}

/**
 * `3661` -> `"1h 1m"`; for container uptimes. Delegates to the one duration
 * format in `@/lib/format/duration`.
 */
export function formatDurationSeconds(
    totalSeconds: number | null | undefined,
    fallback = '—'
): string {
    return formatDuration(totalSeconds, fallback)
}
