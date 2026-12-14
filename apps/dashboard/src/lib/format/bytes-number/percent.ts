/**
 * Percentages with an explicit scale, so a fraction can never be rendered
 * 100× off by guessing: `formatPercent(0.125, { scale: 'fraction' })` and
 * `formatPercent(12.5, { scale: 'percent' })` both give `12.5%`.
 *
 * `scale` is required at compile time and checked at runtime (a mistyped
 * scale throws instead of silently picking one). Absent or non-finite
 * values render as `—`. Default precision keeps up to two decimals.
 */

export type PercentScale = 'fraction' | 'percent'

export interface FormatPercentOptions {
    scale: PercentScale
    /** Fixed decimal places (minimum and maximum). */
    decimals?: number
}

const FALLBACK = '—'

export function formatPercent(
    value: number | null | undefined,
    options: FormatPercentOptions
): string {
    const { scale, decimals } = options
    switch (scale) {
        case 'fraction':
        case 'percent':
            break
        default:
            throw new TypeError(
                "formatPercent requires options.scale to be 'fraction' or 'percent'"
            )
    }
    if (value === null || value === undefined || !Number.isFinite(value))
        return FALLBACK

    const scaled = scale === 'fraction' ? value * 100 : value
    const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: decimals ?? 0,
        maximumFractionDigits: decimals ?? 2,
    }).format(scaled)
    return `${formatted}%`
}
