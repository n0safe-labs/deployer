/**
 * The one number format for counts and quantities: fixed precision, grouped
 * thousands, `—` when there is nothing to show. Render it with `tabular-nums`
 * (the caller owns the class) so digits line up down a column.
 */

const LOCALE = 'en-US'

export type NumberOptions = {
    /** Fixed decimal places. Default `0` — counts never print `.0`. */
    digits?: number
    fallback?: string
}

const formatters = new Map<string, Intl.NumberFormat>()

function formatterFor(digits: number): Intl.NumberFormat {
    const key = String(digits)
    const cached = formatters.get(key)
    if (cached !== undefined) return cached
    const created = new Intl.NumberFormat(LOCALE, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    })
    formatters.set(key, created)
    return created
}

/** `1234.5` -> `"1,235"`; with `{ digits: 1 }` -> `"1,234.5"`. `—` for null / undefined / NaN / Infinity. */
export function formatNumber(
    value: number | null | undefined,
    options: NumberOptions = {}
): string {
    const { digits = 0, fallback = '—' } = options
    if (value === null || value === undefined || !Number.isFinite(value))
        return fallback
    return formatterFor(digits).format(value)
}
