/**
 * Pure formatters. Fixed `en-US` so server and client render the same text and the tests do not
 * depend on the machine locale. Anything unreadable becomes the placeholder, never "0" or "NaN".
 */
export const PLACEHOLDER = '—'

type Maybe<T> = T | null | undefined

function isFiniteNumber(value: Maybe<number>): value is number {
    return typeof value === 'number' && Number.isFinite(value)
}

/** 1234567 -> "1,234,567". */
export function formatNumber(
    value: Maybe<number>,
    options?: Intl.NumberFormatOptions
): string {
    if (!isFiniteNumber(value)) return PLACEHOLDER
    return new Intl.NumberFormat('en-US', options).format(value)
}

/** 1234567 -> "1.2M". For counters where the exact figure is noise. */
export function formatCompact(value: Maybe<number>): string {
    return formatNumber(value, {
        notation: 'compact',
        maximumFractionDigits: 1,
    })
}

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const

/** 1536 -> "1.5 KiB". Binary units, because that is what disks and memory report. */
export function formatBytes(value: Maybe<number>, decimals = 1): string {
    if (!isFiniteNumber(value) || value < 0) return PLACEHOLDER
    let size = value
    let unit = 0
    while (size >= 1024 && unit < BYTE_UNITS.length - 1) {
        size /= 1024
        unit += 1
    }
    if (unit === 0) return `${formatNumber(Math.round(size))} B`
    const factor = 10 ** decimals
    let rounded = Math.round(size * factor) / factor
    if (rounded >= 1024 && unit < BYTE_UNITS.length - 1) {
        rounded = 1
        unit += 1
    }
    const label = BYTE_UNITS[unit] ?? 'B'
    return `${formatNumber(rounded, { maximumFractionDigits: decimals })} ${label}`
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * A duration in milliseconds, at the precision that matters at that size:
 * `420 ms`, `4.2 s`, `42 s`, `3m 05s`, `2h 04m`, `3d 4h`. Always truncates, never rounds up
 * into the next unit.
 */
export function formatDuration(ms: Maybe<number>): string {
    if (!isFiniteNumber(ms) || ms < 0) return PLACEHOLDER
    if (ms < 1000) return `${String(Math.floor(ms))} ms`
    const totalSeconds = Math.floor(ms / 1000)
    if (totalSeconds < 10) return `${(Math.floor(ms / 100) / 10).toFixed(1)} s`
    if (totalSeconds < 60) return `${String(totalSeconds)} s`
    const totalMinutes = Math.floor(totalSeconds / 60)
    if (totalMinutes < 60)
        return `${String(totalMinutes)}m ${pad2(totalSeconds % 60)}s`
    const totalHours = Math.floor(totalMinutes / 60)
    if (totalHours < 24)
        return `${String(totalHours)}h ${pad2(totalMinutes % 60)}m`
    return `${String(Math.floor(totalHours / 24))}d ${String(totalHours % 24)}h`
}

/** `2026-11-19 14:03:22 UTC`: the absolute time shown in tooltips. */
export function formatUtc(date: Date): string {
    if (Number.isNaN(date.getTime())) return PLACEHOLDER
    return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

/** Accepts what APIs and the DOM hand us; returns `null` for anything that is not a real date. */
export function toDate(value: Maybe<string | number | Date>): Date | null {
    if (value === null || value === undefined || value === '') return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

/** `3f9c2a71-…` -> `3f9c2a71`. The full id stays available through the copy button and title. */
export function shortId(id: string, length = 8): string {
    return id.length <= length ? id : id.slice(0, length)
}

/** "Rename project" -> "rename project". Only the first letter: names keep their capitals. */
export function lowerFirst(text: string): string {
    return text.length === 0
        ? text
        : text.charAt(0).toLowerCase() + text.slice(1)
}

/** "ada.lovelace@example.com" -> "AL", "Ada Lovelace" -> "AL", "ada" -> "AD". */
export function initials(name: string): string {
    const base = name.trim().split('@')[0] ?? ''
    const words = base.split(/[\s._-]+/).filter(Boolean)
    const first = words[0]
    if (first === undefined) return '?'
    const last = words.length > 1 ? words[words.length - 1] : undefined
    const letters =
        last === undefined
            ? first.slice(0, 2)
            : first.charAt(0) + last.charAt(0)
    return letters.toUpperCase()
}
