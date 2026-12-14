/**
 * Relative times against an explicit clock. The caller passes `now`, so this
 * module never reads the wall clock and output is deterministic in tests and
 * identical between server and client renders given the same instant.
 *
 * Exact strings by absolute distance from `now` (each unit floored):
 * - under 10 seconds: `just now` (either direction)
 * - under 60 seconds: `45 sec ago` / `in 45 sec`
 * - under 60 minutes: `5 min ago` / `in 5 min`
 * - under 24 hours: `3 hr ago` / `in 3 hr`
 * - under 30 days: `2 d ago` / `in 2 d`
 * - 30 days or more: the absolute UTC date from `formatDate`
 *
 * Invalid `value` or `now` renders as `—`.
 *
 * Arithmetic is delegated to date-fns `differenceInSeconds`; rendering stays
 * custom for the pinned abbreviations above and the explicit clock. The
 * signed diff truncates toward zero (the default), then is absolutised —
 * flooring the signed diff instead would break the just-now band
 * (a signed -9.999s diff must stay `just now`).
 */

import { differenceInSeconds } from 'date-fns'

import { formatDate, formatDateTime, type DateTimeInput } from './date'

const FALLBACK = '—'

function toValidDate(value: Date | string | number): Date | undefined {
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date
}

export function formatRelativeTime(
    value: Date | string | number,
    now: Date | number
): string {
    const valueDate = toValidDate(value)
    const nowDate = toValidDate(now)
    if (!valueDate || !nowDate) return FALLBACK

    const signedSeconds = differenceInSeconds(valueDate, nowDate)
    const absoluteSeconds = Math.abs(signedSeconds)
    if (absoluteSeconds < 10) return 'just now'

    const future = signedSeconds > 0
    const wrap = (text: string) => (future ? `in ${text}` : `${text} ago`)

    if (absoluteSeconds < 60) return wrap(`${String(absoluteSeconds)} sec`)
    if (absoluteSeconds < 3_600)
        return wrap(`${String(Math.floor(absoluteSeconds / 60))} min`)
    if (absoluteSeconds < 86_400)
        return wrap(`${String(Math.floor(absoluteSeconds / 3_600))} hr`)

    const days = Math.floor(absoluteSeconds / 86_400)
    if (days < 30) return wrap(`${String(days)} d`)
    return formatDate(valueDate)
}

/** Tooltip form of an instant; delegates to `formatDateTime` (UTC-pinned). */
export function formatAbsoluteTime(value: DateTimeInput): string {
    return formatDateTime(value)
}
