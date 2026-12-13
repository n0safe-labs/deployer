/**
 * Locale-pinned numbers: `en-US` grouping everywhere, so server-rendered and
 * client-rendered output agree (no hydration mismatch from the viewer's locale).
 *
 * Absent or non-finite values render as `—` rather than `NaN`/`Infinity`.
 * With no `decimals`, `Intl` keeps up to three fraction digits; an explicit
 * value fixes both minimum and maximum fraction digits.
 */

export interface FormatNumberOptions {
    /** Fixed decimal places (minimum and maximum). */
    decimals?: number
}

const FALLBACK = '—'
const formatters = new Map<number | undefined, Intl.NumberFormat>()

function formatter(decimals: number | undefined): Intl.NumberFormat {
    const cached = formatters.get(decimals)
    if (cached) return cached
    const created = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: decimals ?? 0,
        maximumFractionDigits: decimals ?? 3,
    })
    formatters.set(decimals, created)
    return created
}

export function formatNumber(
    value: number | null | undefined,
    options: FormatNumberOptions = {}
): string {
    if (value === null || value === undefined || !Number.isFinite(value))
        return FALLBACK
    return formatter(options.decimals).format(value)
}

/** Whole numbers only; fractional input is rounded by `Intl`. */
export function formatInteger(value: number | null | undefined): string {
    return formatNumber(value, { decimals: 0 })
}
