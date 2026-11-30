/**
 * The time contract: absolute for tooltips, relative for rows, one duration.
 *
 * `formatAbsolute` is `formatDateTime` (locale and UTC pinned in `./date`) and is
 * what a `title` carries. `formatRelative` is the one age/countdown wording table
 * and takes `at` as a parameter — never the wall clock — so a render path stays
 * prerender-safe and a test stays deterministic. Read the clock through `now()`.
 */
import { toDate, formatDateTime } from './date'
import { formatDurationMs } from './duration'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The console tick: 30 s keeps an age fresh without a per-frame render. */
export const TICK_MS = 30_000

export type TimeInput = string | number | Date | null | undefined

let clock: () => number = Date.now

/** Epoch ms from the current clock. Call it in an effect or a tick, not in render. */
export function now(): number {
    return clock()
}

/**
 * Test-only injection point. `setNow(() => fixed)` makes every age deterministic;
 * `setNow(null)` restores the real clock. Nothing else should call it.
 */
export function setNow(source: (() => number) | null): void {
    clock = source ?? Date.now
}

/** `"Sep 14, 2026, 14:30 UTC"` — the tooltip form. `fallback` for absent / unparseable input. */
export function formatAbsolute(value: TimeInput, fallback = '—'): string {
    return formatDateTime(value, fallback)
}

/**
 * `just now` · `3 min ago` · `2 h ago` · `5 d ago`, and the future the same way:
 * `in 45s` · `in 5 min` · `in 2 h` · `in 5 d`.
 *
 * Future-aware on purpose: an expiry must never read `just now` (P1-12). `at` is
 * required so the caller has to supply a clock source — `now()` on the client, a
 * fixed value in a test.
 */
export function formatRelative(
    value: TimeInput,
    at: number,
    fallback = '—'
): string {
    const date = toDate(value)
    if (date === null) return fallback
    const delta = date.getTime() - at
    const size = Math.abs(delta)

    if (delta > 0) {
        if (size < MINUTE) return `in ${String(Math.ceil(size / SECOND))}s`
        if (size < HOUR) return `in ${String(Math.floor(size / MINUTE))} min`
        if (size < DAY) return `in ${String(Math.floor(size / HOUR))} h`
        return `in ${String(Math.floor(size / DAY))} d`
    }

    if (size < MINUTE) return 'just now'
    if (size < HOUR) return `${String(Math.floor(size / MINUTE))} min ago`
    if (size < DAY) return `${String(Math.floor(size / HOUR))} h ago`
    return `${String(Math.floor(size / DAY))} d ago`
}

/**
 * `42_000` -> `"42s"`, `185_000` -> `"3m 05s"`, `8_040_000` -> `"2h 14m"`.
 * Milliseconds in, one shape out; the implementation lives in `./duration`.
 */
export function formatDuration(
    ms: number | null | undefined,
    fallback = '—'
): string {
    return formatDurationMs(ms, fallback)
}
