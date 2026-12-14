/**
 * When a scheduled report is due, and which window it covers.
 *
 * ── WHY THE PERIOD IS THE COMPLETED ONE ────────────────────────────────────
 * A "weekly" report that runs on Monday describes the week that ENDED, not a
 * partial current week. The worker therefore renders the previous calendar period
 * (UTC) and never a moving window: two runs of the same schedule for the same
 * period address the same rows, which is what makes the delivery ledger's unique
 * key meaningful.
 */

export type ReportCadence = 'daily' | 'weekly' | 'monthly'

export type ReportPeriod = {
    readonly start: Date
    readonly end: Date
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The previous completed calendar period in UTC, or null for a paused schedule. */
export function reportPeriodFor(
    cadence: string,
    now: Date
): ReportPeriod | null {
    if (cadence === 'daily') {
        const end = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        )
        return { start: new Date(end.getTime() - DAY_MS), end }
    }
    if (cadence === 'weekly') {
        const today = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        )
        const day = today.getUTCDay()
        // Monday starts the week; `day` is 0 for Sunday, so Sunday is 6 days back.
        const daysSinceMonday = (day + 6) % 7
        const end = new Date(today.getTime() - daysSinceMonday * DAY_MS)
        return { start: new Date(end.getTime() - 7 * DAY_MS), end }
    }
    if (cadence === 'monthly') {
        const end = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
        )
        return {
            start: new Date(
                Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)
            ),
            end,
        }
    }
    return null
}

/**
 * True when this tick should claim and render the period.
 *
 * A schedule created mid-period has no full period behind it yet, so it waits for
 * the next one. A period already recorded (delivered, failed or claimed) is not
 * claimed again: that is the idempotency rule, and it is enforced in the database
 * too by the unique `(config_id, period_start)` index.
 */
export function reportIsDue(input: {
    readonly cadence: string
    readonly createdAt: Date
    readonly now: Date
    readonly lastDeliveredPeriodStart: Date | null
}): ReportPeriod | null {
    const period = reportPeriodFor(input.cadence, input.now)
    if (period === null) return null
    if (input.now.getTime() < period.end.getTime()) return null
    if (input.createdAt.getTime() > period.end.getTime()) return null
    if (
        input.lastDeliveredPeriodStart !== null &&
        input.lastDeliveredPeriodStart.getTime() >= period.start.getTime()
    ) {
        return null
    }
    return period
}
