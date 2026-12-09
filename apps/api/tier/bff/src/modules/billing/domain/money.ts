import { BILLING_CURRENCY_EXPONENTS } from '@deployer/bff-contracts/modules/billing'

/**
 * Money helpers for the billing module.
 *
 * ── WHY BIGINT AND NOT FLOATS ───────────────────────────────────────────────
 * Every amount in this surface is an integer in minor units. A percentage or a
 * unit conversion must not introduce a float into an amount, because a cent that
 * rounds differently between two runs is a reconciliation bug. The arithmetic
 * below therefore converts to `bigint` before dividing; the only floats are the
 * measured quantities that arrive from metering, and `rating.ts` converts those
 * to an integer scale before they meet a price.
 */

/** The minor-unit exponent of an ISO-4217 currency; the ISO default is 2. */
export function currencyExponent(currency: string): number {
    return BILLING_CURRENCY_EXPONENTS[currency.toLowerCase()] ?? 2
}

/** Floor division that also floors negative numerators (BigInt `/` truncates toward zero). */
function floorDivide(numerator: bigint, denominator: bigint): bigint {
    if (denominator === 0n) {
        throw new RangeError('Cannot divide money by zero')
    }
    const quotient = numerator / denominator
    const remainder = numerator % denominator
    const negativeRemainder =
        remainder !== 0n && remainder < 0n !== denominator < 0n
    return negativeRemainder ? quotient - 1n : quotient
}

/**
 * Render integer minor units as a decimal string.
 *
 * Used for display and evidence (a CSV cell or an email body), never for a
 * calculation: the calculation stays in minor units.
 */
export function minorToDecimalString(
    amountMinor: number,
    exponent: number
): string {
    if (!Number.isSafeInteger(amountMinor)) {
        throw new RangeError('A minor-unit amount must be a safe integer')
    }
    if (!Number.isInteger(exponent) || exponent < 0) {
        throw new RangeError(
            'A currency exponent must be a non-negative integer'
        )
    }
    const amount = BigInt(amountMinor)
    const negative = amount < 0n
    const absolute = negative ? -amount : amount
    const factor = 10n ** BigInt(exponent)
    const whole = absolute / factor
    const fraction = absolute % factor
    const sign = negative ? '-' : ''
    if (exponent === 0) return `${sign}${String(whole)}`
    return `${sign}${String(whole)}.${String(fraction).padStart(exponent, '0')}`
}

/**
 * Tax on a taxable subtotal, in minor units.
 *
 * `taxRateBps` is basis points (825 = 8.25%). The result is floored, which is
 * the direction the invoice can defend: a tax line must never exceed the exact
 * percentage of the subtotal it cites.
 */
export function taxMinor(subtotalMinor: number, taxRateBps: number): number {
    if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor < 0) {
        throw new RangeError('A subtotal must be a non-negative safe integer')
    }
    if (
        !Number.isSafeInteger(taxRateBps) ||
        taxRateBps < 0 ||
        taxRateBps > 10_000
    ) {
        throw new RangeError('A tax rate must be between 0 and 10000 bps')
    }
    const tax = floorDivide(BigInt(subtotalMinor) * BigInt(taxRateBps), 10_000n)
    return Number(tax)
}

/** Expose the floor division to the rating arithmetic without duplicating it. */
export function floorMinor(numerator: bigint, denominator: bigint): bigint {
    return floorDivide(numerator, denominator)
}
