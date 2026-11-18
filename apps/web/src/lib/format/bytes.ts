/**
 * The one byte format. IEC (binary) units only, so the same size cannot read
 * `1.5 KiB` on one page and `1.5 KB` on the next. Precision follows magnitude:
 * whole bytes, then 0 / 1 / 2 decimals as the scaled value shrinks below 100 / 10.
 */

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const

/** `1536` -> `"1.5 KiB"`, `250 * 1024 ** 2` -> `"250 MiB"`. `fallback` for absent / non-finite / negative input. */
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
    // `Number(x.toFixed(n))` strips trailing zeros WITHOUT eating integer zeros:
    // `100` stays `100`, unlike a `/.?0+$/` trim which turned 100 MiB into 1 MiB.
    const text =
        unit === 0
            ? String(Math.round(size))
            : String(Number(size.toFixed(digits)))
    return `${text} ${BYTE_UNITS[unit] ?? 'B'}`
}
