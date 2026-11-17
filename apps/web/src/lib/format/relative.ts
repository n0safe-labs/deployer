import { toDate } from './date'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Age, one format: `just now` · `45s ago` · `3 min ago` · `2 h ago` · `5 d ago`.
 *
 * `now` is a parameter, never read from the clock: a render path that calls
 * `Date.now()` fails Next's prerender check (`useNow` exists for the same
 * reason). Past-only on purpose — a future stamp from clock skew clamps to
 * `just now` instead of printing "in 2 h", and the absolute time belongs in the
 * element's `title`. Returns `fallback` when the input is absent or unparseable.
 */
export function formatRelative(
    value: string | number | Date | null | undefined,
    now: number,
    fallback = '—'
): string {
    const date = toDate(value)
    if (date === null) return fallback
    const diff = Math.max(0, now - date.getTime())
    if (diff < 45 * SECOND) return 'just now'
    if (diff < MINUTE) return `${String(Math.floor(diff / SECOND))}s ago`
    if (diff < HOUR) return `${String(Math.floor(diff / MINUTE))} min ago`
    if (diff < DAY) return `${String(Math.floor(diff / HOUR))} h ago`
    return `${String(Math.floor(diff / DAY))} d ago`
}
