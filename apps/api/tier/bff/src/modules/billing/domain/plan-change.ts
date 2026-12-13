import { floorMinor } from './money'

/**
 * Self-serve plan-change arithmetic (`D07`), pure: no I/O, no clock.
 *
 * ── WHY THE STORED PLAN PRICE IS READ AS PER-SEAT HERE ─────────────────────
 * `billing_plan_price.amount_minor` is the interval price row an operator
 * sets per plan/currency. Self-serve seat billing needs a per-seat figure to
 * prorate a seat change at all (a flat subscription price cannot price the
 * 5th seat), so this module treats that stored amount as the PER-SEAT
 * interval price and says so in every explaining line. The legacy flat
 * paths (hosted checkout quantity 1, the invoice subscription line with
 * quantity 1) predate seat billing and are unchanged; see the service's
 * degraded-path note. A plan with no stored price row for the account
 * currency is not sold here at all — resolution is the caller's job and a
 * missing price is a refusal, never a hardcoded fallback.
 *
 * ── WHY PRORATION IS TWO LINES THAT SUM TO THE TOTAL ───────────────────────
 * `(target × targetSeats − current × currentSeats) × remaining fraction`
 * decomposes exactly into upgrading the existing seats at the target price
 * plus the seat delta at the target price. Each line is floored to minor
 * units on its own (the existing money convention) and the total is the sum
 * of the lines, so the preview a screen shows is the amount apply records.
 */

/** Entitlement limits of one stored plan row (`platform_plans`). */
export type PlanLimits = {
    readonly seats: number
    readonly services: number
    readonly storageBytes: number
}

/** Measured usage a downgrade is checked against. */
export type CurrentUsage = {
    readonly seats: number
    readonly services: number
    readonly storageBytes: number
}

/** One dimension where usage exceeds the target plan's limit. */
export type PlanChangeExceeding = {
    readonly kind: 'seats' | 'services' | 'storage'
    readonly current: number
    readonly limit: number
}

export type PlanProrationLine = {
    readonly kind:
        'plan_price_difference' | 'seat_difference' | 'remaining_period'
    readonly description: string
    readonly amountMinor: number
    readonly currency: string
}

export type PlanProration = {
    readonly lines: readonly PlanProrationLine[]
    readonly totalMinor: number
    readonly remainingFractionBps: number
}

/**
 * Which dimensions exceed the target plan. Seats are checked twice over:
 * the people who exist today AND the seats being bought now — buying fewer
 * seats than there are people, or more seats than the plan allows, both
 * leave the account outside the target entitlement. Services and storage
 * are per-project maxima (the catalogue's limits are per project).
 */
export function exceedingUsage(input: {
    readonly actual: CurrentUsage
    readonly requestedSeats: number
    readonly limits: PlanLimits
}): PlanChangeExceeding[] {
    const exceeding: PlanChangeExceeding[] = []
    const seatsOffending = Math.max(input.actual.seats, input.requestedSeats)
    if (seatsOffending > input.limits.seats) {
        exceeding.push({
            kind: 'seats',
            current: seatsOffending,
            limit: input.limits.seats,
        })
    }
    if (input.actual.services > input.limits.services) {
        exceeding.push({
            kind: 'services',
            current: input.actual.services,
            limit: input.limits.services,
        })
    }
    if (input.actual.storageBytes > input.limits.storageBytes) {
        exceeding.push({
            kind: 'storage',
            current: input.actual.storageBytes,
            limit: input.limits.storageBytes,
        })
    }
    return exceeding
}

function proratedLine(
    numerator: bigint,
    remainingMs: bigint,
    periodMs: bigint
): number {
    if (periodMs <= 0n || remainingMs <= 0n) return 0
    const clamped = remainingMs > periodMs ? periodMs : remainingMs
    return Number(floorMinor(numerator * clamped, periodMs))
}

/**
 * The prorated consequence of `currentSeats @ currentPerSeat` becoming
 * `targetSeats @ targetPerSeat` for the remainder of the period. A negative
 * total is a credit (downgrade). All amounts integer minor units; the only
 * division is the remaining/period fraction, floored per line.
 */
export function proratePlanChange(input: {
    readonly currentPerSeatMinor: number
    readonly targetPerSeatMinor: number
    readonly currentSeats: number
    readonly targetSeats: number
    readonly remainingMs: number
    readonly periodMs: number
    readonly currency: string
    readonly currentPlanName: string | null
    readonly targetPlanName: string
}): PlanProration {
    const periodMs = BigInt(Math.max(0, Math.trunc(input.periodMs)))
    const remainingMs = BigInt(
        Math.min(
            Math.max(0, Math.trunc(input.remainingMs)),
            Math.max(0, Math.trunc(input.periodMs))
        )
    )
    const remainingFractionBps =
        periodMs > 0n ? Number((remainingMs * 10_000n) / periodMs) : 0

    const currentName = input.currentPlanName ?? 'No current plan'
    const planDifference =
        (BigInt(input.targetPerSeatMinor) - BigInt(input.currentPerSeatMinor)) *
        BigInt(input.currentSeats)
    const seatDifference =
        BigInt(input.targetSeats - input.currentSeats) *
        BigInt(input.targetPerSeatMinor)

    const planLine = proratedLine(planDifference, remainingMs, periodMs)
    const seatLine = proratedLine(seatDifference, remainingMs, periodMs)
    const totalMinor = planLine + seatLine

    const fractionText = `${String(remainingFractionBps)} bps of the period remaining`
    return {
        lines: [
            {
                kind: 'plan_price_difference',
                description:
                    `${input.targetPlanName} (${String(input.targetPerSeatMinor)} minor/seat) vs ` +
                    `${currentName} (${String(input.currentPerSeatMinor)} minor/seat) ` +
                    `for ${String(input.currentSeats)} existing seat(s), ${fractionText}.`,
                amountMinor: planLine,
                currency: input.currency,
            },
            {
                kind: 'seat_difference',
                description:
                    `${String(input.targetSeats - input.currentSeats)} seat change ` +
                    `at the ${input.targetPlanName} price (${String(input.targetPerSeatMinor)} minor/seat), ${fractionText}.`,
                amountMinor: seatLine,
                currency: input.currency,
            },
            {
                kind: 'remaining_period',
                description: `Total prorated charge is the sum of the lines above (${fractionText} of the period remaining); a negative total is a credit. This line carries no additional amount.`,
                amountMinor: 0,
                currency: input.currency,
            },
        ],
        totalMinor,
        remainingFractionBps,
    }
}
