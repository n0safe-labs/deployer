import type { BillingBudgetPeriod } from '@deployer/bff-contracts/modules/billing'

/**
 * UTC budget windows and the metering window a report may ask for.
 *
 * ── WHY UTC ─────────────────────────────────────────────────────────────────
 * A budget is a finance fact, and two replicas evaluating the same budget must
 * agree on which month they are in. The database stores timestamptz, the period
 * boundary is computed in UTC, and the UI labels it in the operator's zone.
 *
 * ── WHY THE METERING WINDOW IS BOUNDED TO 90 DAYS ───────────────────────────
 * Runtime metering retains 90 days. A budget whose period started earlier can
 * still be displayed, but its observed amount is `not_checked` rather than a
 * number computed from a truncated window — a partial month reported as a full
 * one is worse than no number.
 */

const DAY_MS = 24 * 60 * 60 * 1000

export type MeteringWindow = '7d' | '30d' | '90d'

export type PeriodWindow = {
    readonly start: Date
    readonly end: Date
}

/** The UTC window a budget resets on, containing `now`. */
export function budgetPeriodWindow(
    period: BillingBudgetPeriod,
    now: Date
): PeriodWindow {
    const year = now.getUTCFullYear()
    const month = now.getUTCMonth()
    if (period === 'monthly') {
        return {
            start: new Date(Date.UTC(year, month, 1)),
            end: new Date(Date.UTC(year, month + 1, 1)),
        }
    }
    if (period === 'quarterly') {
        const quarterStart = Math.floor(month / 3) * 3
        return {
            start: new Date(Date.UTC(year, quarterStart, 1)),
            end: new Date(Date.UTC(year, quarterStart + 3, 1)),
        }
    }
    return {
        start: new Date(Date.UTC(year, 0, 1)),
        end: new Date(Date.UTC(year + 1, 0, 1)),
    }
}

/** The smallest metering window that covers a period starting at `start`, or null past retention. */
export function meteringWindowFor(
    start: Date,
    now: Date
): MeteringWindow | null {
    const ageMs = now.getTime() - start.getTime()
    if (ageMs <= 7 * DAY_MS) return '7d'
    if (ageMs <= 30 * DAY_MS) return '30d'
    if (ageMs <= 90 * DAY_MS) return '90d'
    return null
}

/** Inclusive start of a range query, as the instant `range` covers. */
export function rangeStart(range: MeteringWindow, now: Date): Date {
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30
    return new Date(now.getTime() - days * DAY_MS)
}

/**
 * Observed ÷ amount in basis points, floored.
 *
 * Null when the amount is zero (a ratio against nothing has no meaning) or the
 * observed figure is null (the leg did not answer).
 */
export function utilizationBps(
    observedAmountMinor: number | null,
    amountMinor: number
): number | null {
    if (observedAmountMinor === null || amountMinor <= 0) return null
    return Number((BigInt(observedAmountMinor) * 10_000n) / BigInt(amountMinor))
}

/** Thresholds the observed spend has crossed, ascending. */
export function crossedThresholds(
    observedAmountMinor: number | null,
    amountMinor: number,
    thresholds: readonly number[]
): number[] {
    if (observedAmountMinor === null) return []
    const observed = BigInt(observedAmountMinor)
    return [...new Set(thresholds)]
        .sort((left, right) => left - right)
        .filter(
            (threshold) =>
                observed * 100n >= BigInt(threshold) * BigInt(amountMinor)
        )
}
