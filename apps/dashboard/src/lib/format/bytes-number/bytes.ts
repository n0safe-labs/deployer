/**
 * IEC byte sizes: `0 B`, `1.5 KiB`, `2 MiB`.
 *
 * Precision follows magnitude (100+ → no decimals, 10+ → one, below → two) with
 * trailing zeros trimmed, so exact powers read cleanly. An explicit `decimals`
 * is honoured as a fixed precision instead. Absent, non-finite, or negative
 * input has no sane size and renders as the em-dash fallback, `—`.
 */

export interface FormatBytesOptions {
    /** Fixed decimal places; when omitted, precision follows magnitude. */
    decimals?: number
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const
const FALLBACK = '—'

function magnitudeDecimals(value: number): number {
    if (value >= 100) return 0
    if (value >= 10) return 1
    return 2
}

function trimFixed(value: number, decimals: number): string {
    const fixed = value.toFixed(decimals)
    if (!fixed.includes('.')) return fixed
    return fixed.replace(/\.?0+$/, '')
}

export function formatBytes(
    bytes: number | null | undefined,
    options: FormatBytesOptions = {}
): string {
    if (
        bytes === null ||
        bytes === undefined ||
        !Number.isFinite(bytes) ||
        bytes < 0
    )
        return FALLBACK

    let unit = 0
    let value = bytes
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024
        unit += 1
    }

    if (unit === 0) return `${String(Math.round(value))} B`

    const decimals = options.decimals ?? magnitudeDecimals(value)
    const formatted =
        options.decimals === undefined
            ? trimFixed(value, decimals)
            : value.toFixed(decimals)
    return `${formatted} ${UNITS[unit] ?? ''}`
}
