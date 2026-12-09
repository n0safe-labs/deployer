import { nextRunAt } from '@deployer/capabilities'

/**
 * The release policy's schedule trigger, as the clock sees it.
 *
 * The saved policy is mirrored into `services.provider_config` as flat, JSON-safe keys
 * (`releaseMode`, `releaseSchedule`, `releaseTimezone`, `releaseCatchUp`). This module is
 * the only reader of those keys: it decides whether a service has a schedule at all, and
 * which occurrence the clock owes. Pure — the repository supplies rows, the scheduler acts.
 */

export type DeploymentScheduleCatchUp = 'skip' | 'runOnce'

export type DeploymentSchedule = {
    /** A five-field cron expression. */
    readonly cron: string
    /** The IANA zone the cron fields are read in. */
    readonly timezone: string
    readonly catchUp: DeploymentScheduleCatchUp
}

export type DeploymentScheduleDecision = {
    /** The occurrence to deploy now; null when there is nothing to fire. */
    readonly dueAt: Date | null
    /** The next occurrence after `now`; the scheduler's wake. */
    readonly nextAt: Date | null
    /**
     * The occurrence a `skip` policy consumed without deploying. The scheduler records it
     * so the same missed slot is not reconsidered on every wake.
     */
    readonly skippedAt: Date | null
}

const textOf = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : ''

/**
 * The schedule a service's saved provider config declares, or null.
 *
 * Only `releaseMode === 'schedule'` counts: a policy that keeps a cron while its mode is
 * `push` must not fire. A missing/blank cron is "no schedule", not "run at the default" —
 * firing a release because a field was empty is the one mistake this trigger cannot make.
 */
export function deploymentScheduleOf(
    providerConfig: unknown
): DeploymentSchedule | null {
    if (
        providerConfig === null ||
        typeof providerConfig !== 'object' ||
        Array.isArray(providerConfig)
    ) {
        return null
    }
    const config = providerConfig as Record<string, unknown>
    if (textOf(config.releaseMode) !== 'schedule') return null

    const cron = textOf(config.releaseSchedule)
    if (cron === '') return null

    const timezone = textOf(config.releaseTimezone)
    return {
        cron,
        timezone: timezone === '' ? 'UTC' : timezone,
        catchUp: config.releaseCatchUp === 'runOnce' ? 'runOnce' : 'skip',
    }
}

/** Stable idempotency key for one occurrence; the same instant always names the same slot. */
export function slotOf(date: Date): string {
    return date.toISOString()
}

/** How many occurrences we are willing to walk to find the most recent missed slot. */
const MAX_CATCH_UP_STEPS = 512

/**
 * Decide what one service's schedule owes at `now`.
 *
 * Anchor is the last time the clock acted (`lastRunAt`), or the service's creation when it
 * never acted. The first occurrence strictly after that anchor is the candidate. If it is in
 * the future, nothing is due.
 *
 * When the candidate is due we walk forward to the most recent occurrence at or before
 * `now` — the "current" slot. With `runOnce`, one release fires for that slot after downtime;
 * with `skip`, the missed slot is consumed (`skippedAt`) and the clock jumps to the first
 * future occurrence. A slot the state already recorded (`lastSlot`) is never fired twice.
 *
 * A non-positive/NaT anchor yields no decision rather than a release at an invented time.
 */
export function dueDeploymentSchedule(input: {
    readonly schedule: DeploymentSchedule
    readonly anchor: Date
    readonly now: Date
    readonly lastSlot?: string | null
}): DeploymentScheduleDecision {
    const { schedule, anchor, now } = input
    if (
        !Number.isFinite(anchor.getTime()) ||
        !Number.isFinite(now.getTime())
    ) {
        return { dueAt: null, nextAt: null, skippedAt: null }
    }

    const spec = {
        kind: 'cron' as const,
        expression: schedule.cron,
        timezone: schedule.timezone,
    }
    const first = nextRunAt(spec, anchor)
    if (!first.ok) return { dueAt: null, nextAt: null, skippedAt: null }
    if (first.at.getTime() > now.getTime()) {
        return { dueAt: null, nextAt: first.at, skippedAt: null }
    }

    // The first due occurrence may be far behind: walk to the most recent one so a long
    // outage produces ONE release for the current slot, not a burst. The cap keeps a
    // pathological every-minute cron from making this cycle unbounded; when it is reached
    // the oldest slot we found is still a correct, idempotent occurrence to act on.
    let latest = first.at
    for (let step = 0; step < MAX_CATCH_UP_STEPS; step += 1) {
        const following = nextRunAt(spec, latest)
        if (!following.ok || following.at.getTime() > now.getTime()) break
        latest = following.at
    }

    const slot = slotOf(latest)
    const afterNow = nextRunAt(spec, now)
    const nextAt = afterNow.ok ? afterNow.at : null

    if (input.lastSlot === slot) {
        // This slot is already represented in the state row (a peer acted, or this process
        // acted before a crash). Waiting for the next occurrence is the safe answer.
        return { dueAt: null, nextAt, skippedAt: null }
    }

    const missed = latest.getTime() > first.at.getTime()
    if (missed && schedule.catchUp === 'skip') {
        return { dueAt: null, nextAt, skippedAt: latest }
    }

    return { dueAt: latest, nextAt, skippedAt: null }
}
