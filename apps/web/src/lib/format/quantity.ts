/**
 * Quantities, one format each. Every visible byte, duration and percent in the
 * console comes from here so one size cannot read `1.5 KiB` on one page and
 * `1.5 KB` on the next.
 */

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const

/** `1536` -> `"1.5 KiB"`. IEC (binary) units only. `fallback` for absent / non-finite / negative input. */
export function formatBytes(
    value: number | null | undefined,
    fallback = '—'
): string {
    if (
        value === null ||
        value === undefined ||
        !Number.isFinite(value) ||
        value < 0
    )
        return fallback
    let size = value
    let unit = 0
    while (size >= 1024 && unit < BYTE_UNITS.length - 1) {
        size /= 1024
        unit += 1
    }
    const digits = unit === 0 || size >= 100 ? 0 : size >= 10 ? 1 : 2
    const text =
        unit === 0
            ? String(Math.round(size))
            : String(Number(size.toFixed(digits)))
    return `${text} ${BYTE_UNITS[unit] ?? 'B'}`
}

/** `45` -> `"45s"`, `185` -> `"3m 05s"`, `7800` -> `"2h 10m"`, `100800` -> `"1d 4h"`. */
export function formatDuration(
    totalSeconds: number | null | undefined,
    fallback = '—'
): string {
    if (
        totalSeconds === null ||
        totalSeconds === undefined ||
        !Number.isFinite(totalSeconds) ||
        totalSeconds < 0
    )
        return fallback
    const s = Math.floor(totalSeconds)
    const m = Math.floor(s / 60)
    const h = Math.floor(m / 60)
    const d = Math.floor(h / 24)
    if (d > 0) return `${String(d)}d ${String(h % 24)}h`
    if (h > 0) return `${String(h)}h ${String(m % 60)}m`
    if (m > 0) return `${String(m)}m ${String(s % 60).padStart(2, '0')}s`
    return `${String(s)}s`
}

/** `0.042` -> `"4.2%"` (metrics). Input is a fraction, not a percentage. */
export function formatPercent(
    fraction: number | null | undefined,
    fallback = '—'
): string {
    if (fraction === null || fraction === undefined || !Number.isFinite(fraction))
        return fallback
    return `${(fraction * 100).toFixed(1).replace(/\.0$/, '')}%`
}

/** `0.42` -> `"42%"` (capacity). Input is a fraction, not a percentage. */
export function formatPercentWhole(
    fraction: number | null | undefined,
    fallback = '—'
): string {
    if (fraction === null || fraction === undefined || !Number.isFinite(fraction))
        return fallback
    return `${String(Math.round(fraction * 100))}%`
}
