import {
    BILLING_BUYER_TAX_ID_SETTING,
    BILLING_CURRENCY_EXPONENTS,
    BILLING_SELLER_ADDRESS_SETTING,
    BILLING_SELLER_NAME_SETTING,
    BILLING_SELLER_TAX_ID_SETTING,
    type BillingBudgetState,
    type BillingCheckoutSession,
    type BillingInvoiceStatus,
    type BillingProvider,
    type BillingReconciliationLine,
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

function safeDownloadName(
    filename: string | null,
    fallback: string,
    extension: string
): string {
    const raw = (filename ?? '').split('/').pop() ?? ''
    const cleaned = raw
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[.-]+/, '')
        .replace(/-+/g, '-')
    const base = cleaned === '' ? fallback : cleaned
    return base.toLowerCase().endsWith(extension) ? base : `${base}${extension}`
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
    return safeDownloadName(filename, fallback, '.csv')
}

/** The same safety for an invoice PDF: the API name wins, the extension is forced. */
export function pdfDownloadName(
    filename: string | null,
    fallback = 'invoice'
): string {
    return safeDownloadName(filename, fallback, '.pdf')
}

/**
 * Bytes for a PDF that arrived inside a JSON file envelope. A backend that
 * cannot stream bytes returns the document as text: either the raw `%PDF`
 * latin-1 payload or its base64 encoding. Anything else is treated as latin-1
 * text rather than guessing an encoding that would corrupt the file.
 */
export function decodePdfFileText(text: string): Uint8Array<ArrayBuffer> {
    const trimmed = text.trim()
    const bytesFromLatin1 = (value: string): Uint8Array<ArrayBuffer> => {
        const bytes = new Uint8Array(value.length)
        for (let index = 0; index < value.length; index += 1) {
            bytes[index] = value.charCodeAt(index) & 0xff
        }
        return bytes
    }
    if (trimmed.startsWith('%PDF')) return bytesFromLatin1(text)
    if (typeof atob === 'function' && trimmed !== '') {
        try {
            return bytesFromLatin1(atob(trimmed.replace(/\s/g, '')))
        } catch {
            return bytesFromLatin1(text)
        }
    }
    return bytesFromLatin1(text)
}

// ─── D07 self-serve: typed refusals and reconciliation labels ───────────────
//
// The preview/apply/history/PDF/reconciliation replies are the contract types
// themselves (`BillingPlanChangePreview`, `BillingPlanChange`,
// `BillingInvoicePdf`, `BillingInvoiceReconciliation`) and the screens read
// them directly. What needs a pure reader here is only what arrives inside a
// thrown domain error: the apply `CONFLICT` payload (`refusalCode` +
// `exceeding`) and the PDF `FAILED_DEPENDENCY` payload (`missingSetting`).

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringAt(
    record: Record<string, unknown> | null,
    keys: readonly string[]
): string | null {
    if (record === null) return null
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string' && value.trim() !== '') return value
    }
    return null
}

function numberAt(
    record: Record<string, unknown> | null,
    keys: readonly string[]
): number | null {
    if (record === null) return null
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'number' && Number.isFinite(value)) return value
    }
    return null
}

/** Every record nested under `data`/`cause`, the shapes an oRPC domain error arrives in. */
function nestedRecords(value: unknown, depth = 0): Record<string, unknown>[] {
    const record = asRecord(value)
    if (record === null || depth > 4) return []
    const records = [record]
    for (const key of ['data', 'cause', 'error', 'refusal', 'details']) {
        records.push(...nestedRecords(record[key], depth + 1))
    }
    return records
}

function arrayAt(
    record: Record<string, unknown> | null,
    keys: readonly string[]
): unknown[] {
    if (record === null) return []
    for (const key of keys) {
        const value = record[key]
        if (Array.isArray(value)) return value
    }
    return []
}

export interface PlanChangeExceedsView {
    kind: string
    current: number | null
    limit: number | null
    unit: string | null
    label: string | null
}

function exceedsKind(rawKind: string | null): string {
    const lowered = (rawKind ?? '').trim().toLowerCase()
    if (lowered.includes('seat')) return 'seats'
    if (lowered.includes('stor')) return 'storage'
    if (lowered.includes('service')) return 'services'
    return lowered === '' ? 'resource' : lowered
}

function exceedsView(
    record: Record<string, unknown>
): PlanChangeExceedsView | null {
    const current = numberAt(record, ['current', 'actual', 'used', 'quantity'])
    const limit = numberAt(record, [
        'limit',
        'maximum',
        'max',
        'targetLimit',
        'allowed',
    ])
    // A lone message/label object is not an exceedance: a figure on both sides is.
    if (current === null || limit === null) return null
    return {
        kind: exceedsKind(
            stringAt(record, ['kind', 'resource', 'dimension', 'type'])
        ),
        current,
        limit,
        unit: stringAt(record, ['unit']),
        label: stringAt(record, [
            'label',
            'name',
            'message',
            'detail',
            'reason',
        ]),
    }
}

const EXCEEDS_ARRAY_KEYS = [
    'exceeding',
    'exceeds',
    'blockers',
    'violations',
    'refusal',
] as const

/**
 * What a refused plan change says exceeds the target, read from the apply
 * `CONFLICT` error (`error.data.exceeding`). A preview carries the same
 * figures as typed data (`preview.refusal.exceeding`) and the screen reads
 * those directly; this reader is for the thrown form only.
 */
export function planChangeExceedsFromUnknown(
    raw: unknown
): PlanChangeExceedsView[] {
    const found: PlanChangeExceedsView[] = []
    const seen = new Set<string>()
    for (const record of nestedRecords(raw)) {
        for (const entry of arrayAt(record, EXCEEDS_ARRAY_KEYS)) {
            const entryRecord = asRecord(entry)
            if (entryRecord === null) continue
            // A nested refusal object names its dimensions in `exceeding`;
            // the array walk above already collected those entries.
            const view = exceedsView(entryRecord)
            if (view === null) continue
            const key = `${view.kind}|${String(view.current)}|${String(view.limit)}`
            if (seen.has(key)) continue
            seen.add(key)
            found.push(view)
        }
        const lone = exceedsView(record)
        if (lone !== null) {
            const key = `${lone.kind}|${String(lone.current)}|${String(lone.limit)}`
            if (!seen.has(key)) {
                seen.add(key)
                found.push(lone)
            }
        }
    }
    return found
}

export type PlanChangeRefusalCode = 'below_current_usage' | 'usage_not_checked'

/** The refusal code inside a thrown plan-change error, if it carries one. */
export function planChangeRefusalCodeFromUnknown(
    raw: unknown
): PlanChangeRefusalCode | null {
    for (const record of nestedRecords(raw)) {
        const code = stringAt(record, ['refusalCode', 'code'])
        if (code === 'below_current_usage' || code === 'usage_not_checked') {
            return code
        }
    }
    return null
}

export interface MissingTaxIdentityView {
    code: string | null
    /** Exactly the setting the backend named; never paraphrased in the UI. */
    missingSetting: string
    message: string | null
}

const TAX_SETTING_KEYS = [
    BILLING_SELLER_NAME_SETTING,
    BILLING_SELLER_TAX_ID_SETTING,
    BILLING_SELLER_ADDRESS_SETTING,
    BILLING_BUYER_TAX_ID_SETTING,
] as const

/**
 * The typed invoice-PDF refusal: an exact `missingSetting` key, read from the
 * error payload when the transport carries it, else named in the refusal
 * message (the contract says the key travels in one or the other). `null`
 * when the failure names no setting — the screen then shows the server's own
 * message instead of inventing a missing field.
 */
export function missingTaxIdentityFromUnknown(
    raw: unknown
): MissingTaxIdentityView | null {
    for (const record of nestedRecords(raw)) {
        const value = record['missingSetting'] ?? record['missingSettings']
        const setting =
            typeof value === 'string' && value.trim() !== ''
                ? value
                : Array.isArray(value)
                  ? (value.find(
                        (entry): entry is string =>
                            typeof entry === 'string' && entry.trim() !== ''
                    ) ?? null)
                  : null
        const message = stringAt(record, [
            'message',
            'reason',
            'detail',
            'error',
        ])
        if (setting !== null) {
            return {
                code: stringAt(record, ['code', 'type', 'kind', 'errorCode']),
                missingSetting: setting,
                message,
            }
        }
        if (message !== null) {
            const named = TAX_SETTING_KEYS.find((key) => message.includes(key))
            if (named !== undefined) {
                return {
                    code: stringAt(record, [
                        'code',
                        'type',
                        'kind',
                        'errorCode',
                    ]),
                    missingSetting: named,
                    message,
                }
            }
        }
    }
    return null
}

/**
 * The applied rate of a reconciliation line as one label: the minor-unit
 * price of one `unitSize`, formatted with the line/top currency. A null rate
 * (a line with no metered dimension) stays null — never a fabricated price.
 */
export function reconciliationRateLabel(
    line: BillingReconciliationLine,
    currency: string
): string | null {
    if (line.rateMinorPerUnit === null) return null
    const price = formatMinor(line.rateMinorPerUnit, currency)
    if (price === null) return null
    return line.unitSize === null
        ? price
        : `${price} per ${String(line.unitSize)}`
}

/** The metering window a reconciliation line was rated over, as `from → to`. */
export function reconciliationWindowLabel(
    line: BillingReconciliationLine
): string {
    return `${line.window.from.slice(0, 10)} → ${line.window.to.slice(0, 10)}`
}
