/**
 * The one percent format. The scale is required at the call site because a
 * ratio (`0.042`) and a percentage (`4.2`) are both plausible inputs and a
 * silent default is how `0.4%` becomes `40%`.
 *
 * Precision: whole numbers at or above 10, up to two decimals below 10 with
 * trailing zeros trimmed, so `0.4%` and `9.95%` both stay readable.
 */

export type PercentScale = 'fraction' | 'percent'

export type PercentOptions = {
    /** `fraction` for 0–1 ratios, `percent` for 0–100 values. Required. */
    scale: PercentScale
    fallback?: string
}

/** `formatPercent(0.042, { scale: 'fraction' })` -> `"4.2%"`; `{ scale: 'percent' }` takes `4.2`. */
export function formatPercent(
    value: number | null | undefined,
    options: PercentOptions
): string {
    const { scale, fallback = '—' } = options
    if (value === null || value === undefined || !Number.isFinite(value))
        return fallback
    const pct = scale === 'fraction' ? value * 100 : value
    const text =
        Math.abs(pct) >= 10
            ? String(Math.round(pct))
            : String(Number(pct.toFixed(2)))
    return `${text}%`
}
