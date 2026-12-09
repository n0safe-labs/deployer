import {
    BILLING_CURRENCY_EXPONENTS,
    type BillingBudgetState,
    type BillingCheckoutSession,
    type BillingInvoiceStatus,
    type BillingProvider,
    type BillingShowbackLine,
    type BillingSubscriptionStatus,
} from '@deployer/bff-contracts/modules/billing'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The Billing screens' pure arithmetic and wording.
 *
 * ── WHY MONEY NEVER GOES THROUGH A FLOAT ────────────────────────────────────
 * Every amount on the wire is an integer in minor units. Turning it into major
 * units with `amount / 100` is wrong twice: it loses cents for large values and
 * it is wrong outright for a zero-decimal currency (JPY has no minor unit). The
 * exponent map from the contract is the one source, and the split below uses
 * integer division so the digits are exact before `Intl` renders them.
 *
 * ── WHY `null` IS NEVER RENDERED AS ZERO ────────────────────────────────────
 * A null cost means "no active rate valued this measurement"; a null observed
 * amount means "no showback leg answered". Both are returned as `null` here and
 * the screens print "Not priced" / "Not checked". Only a real 0 becomes `$0.00`.
 */

/** The ISO minor-unit exponent for a currency; an unknown code uses the ISO default of 2. */
export function currencyExponent(currency: string): number {
    return BILLING_CURRENCY_EXPONENTS[currency.trim().toLowerCase()] ?? 2
}

/**
 * An integer amount in minor units as a localized currency string.
 * `null` means "not priced" and stays null, so a caller cannot print `$0.00`.
 */
export function formatMinor(
    amountMinor: number | null,
    currency: string
): string | null {
    if (amountMinor === null || !Number.isFinite(amountMinor)) return null
    const code = currency.trim().toUpperCase()
    const exponent = currencyExponent(currency)
    const divisor = 10 ** exponent
    const negative = amountMinor < 0
    const absolute = Math.abs(Math.trunc(amountMinor))
    const whole = Math.floor(absolute / divisor)
    const fraction = absolute - whole * divisor
    const major =
        exponent === 0
            ? String(whole)
            : `${String(whole)}.${String(fraction).padStart(exponent, '0')}`

    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: code,
            minimumFractionDigits: exponent,
            maximumFractionDigits: exponent,
        }).format(Number(major) * (negative ? -1 : 1))
    } catch {
        // An unknown three-letter code is not a currency `Intl` accepts; still show
        // the exact digits rather than pretending the value is unreadable.
        return `${negative ? '-' : ''}${major} ${code}`
    }
}

/**
 * An amount in minor units as the plain major-unit text an operator edits
 * ("1234" usd → "12.34", "1200" jpy → "1200"). No symbol or grouping: this is
 * what goes back into a text input.
 */
export function majorInputFromMinor(
    amountMinor: number,
    currency: string
): string {
    const exponent = currencyExponent(currency)
    if (exponent === 0) return String(amountMinor)
    const divisor = 10 ** exponent
    const whole = Math.floor(amountMinor / divisor)
    const fraction = amountMinor - whole * divisor
    return `${String(whole)}.${String(fraction).padStart(exponent, '0')}`
}

/**
 * Parse an operator-typed major-unit amount ("12.50") into minor units for the
 * given currency. Returns null for a non-positive/non-numeric value; a third
 * decimal is rounded half-up, and JPY rejects a fractional part by rounding it.
 */
export function parseMajorAmount(
    input: string,
    currency: string
): number | null {
    const cleaned = input.trim().replace(/[\s,]/g, '')
    if (!/^\d+(\.\d*)?$/.test(cleaned)) return null
    const [wholeText = '', fractionText = ''] = cleaned.split('.')
    const whole = Number(wholeText)
    if (!Number.isSafeInteger(whole)) return null
    const exponent = currencyExponent(currency)
    const kept = fractionText.slice(0, exponent).padEnd(exponent, '0')
    const fraction = kept === '' ? 0 : Number(kept)
    let minor = whole * 10 ** exponent + fraction
    if (fractionText.length > exponent && Number(fractionText[exponent]) >= 5) {
        minor += 1
    }
    return Number.isSafeInteger(minor) ? minor : null
}

/** Observed ÷ amount in basis points. A missing observation or a zero budget is null, not 0. */
export function budgetUtilizationBps(
    observedAmountMinor: number | null,
    amountMinor: number
): number | null {
    if (observedAmountMinor === null || amountMinor <= 0) return null
    return Math.max(0, Math.round((observedAmountMinor / amountMinor) * 10_000))
}

/**
 * The budget's state from the numbers a response carries. `not_checked` wins
 * whenever the observation is missing: drawing an unread budget as "under" is
 * the exact false claim the screen exists to avoid.
 */
export function budgetState(
    observedAmountMinor: number | null,
    amountMinor: number,
    thresholds: readonly number[]
): BillingBudgetState {
    if (observedAmountMinor === null) return 'not_checked'
    if (amountMinor <= 0) {
        return observedAmountMinor > 0 ? 'exceeded' : 'under'
    }
    const bps = budgetUtilizationBps(observedAmountMinor, amountMinor)
    if (bps === null) return 'not_checked'
    if (bps >= 10_000) return 'exceeded'
    const lowest = thresholds
        .filter((threshold) => threshold > 0)
        .reduce((min, threshold) => Math.min(min, threshold), Infinity)
    if (lowest !== Infinity && bps >= lowest * 100) return 'warning'
    return 'under'
}

/**
 * The row's primary label. `*` is the contract's "every environment" marker and
 * is not printed; a real environment is appended as context.
 */
export function showbackRowLabel(
    line: Pick<BillingShowbackLine, 'label' | 'projectName' | 'environment'>
): string {
    const trimmed = line.label.trim()
    const base = trimmed !== '' ? trimmed : (line.projectName ?? 'Unassigned')
    const environment = line.environment?.trim() ?? ''
    if (environment === '' || environment === '*') return base
    return `${base} · ${environment}`
}

/** Paid is live; a failed collection is a fault; every other standing is neutral. */
export function invoiceStatusTone(status: BillingInvoiceStatus): Tone {
    if (status === 'paid') return 'live'
    if (status === 'past_due' || status === 'uncollectible') return 'fault'
    return 'idle'
}

export function subscriptionStatusTone(
    status: BillingSubscriptionStatus
): Tone {
    if (status === 'active') return 'live'
    if (status === 'past_due' || status === 'unpaid') return 'fault'
    // Setup is in flight, not a failure; orange is reserved for work in motion.
    if (status === 'incomplete') return 'motion'
    return 'idle'
}

/**
 * What the provider panel says. Manual mode is a complete mode, not a
 * misconfiguration: nothing is charged by the console either way.
 */
export function providerConfiguredLabel(
    provider: BillingProvider,
    configured: boolean
): string {
    if (provider === 'manual') {
        return 'Manual/offline billing. No payment is taken in the console.'
    }
    if (configured) return 'Stripe is configured.'
    return 'Stripe is not configured. Manual/offline billing: no provider key is configured.'
}

/**
 * The sentence a manual checkout shows. A provider-returned instruction wins;
 * the fallback says exactly what happens to the money (nothing, here).
 */
export function manualInstructions(
    session: Pick<BillingCheckoutSession, 'manual' | 'instructions'>
): string | null {
    if (!session.manual) return null
    const instructions = session.instructions?.trim() ?? ''
    if (instructions !== '') return instructions
    return 'Manual/offline billing: no payment was taken by the platform. Complete the change with the provider outside the console; the subscription status is recorded here once it is confirmed.'
}

/**
 * A safe download name for a returned CSV. The API picks the name; this keeps a
 * path or a missing extension from becoming a directory traversal or a file the
 * browser opens instead of saving.
 */
export function csvDownloadName(
    filename: string | null,
    fallback = 'billing-export'
): string {
    const raw = (filename ?? '').split('/').pop() ?? ''
    const cleaned = raw
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[.-]+/, '')
        .replace(/-+/g, '-')
    const base = cleaned === '' ? fallback : cleaned
    return base.toLowerCase().endsWith('.csv') ? base : `${base}.csv`
}
