import type {
    ServiceHealthAlerting,
    ServiceHealthEnvironmentHistory,
    ServiceHealthHistory,
    ServiceHealthHistoryPoint,
    ServiceHealthLastProbe,
    ServiceHealthProbeStatus,
    ServiceHealthUptime,
    ServiceHealthUptimeWindow,
} from '@deployer/bff-contracts'

/**
 * How much history the Health tab carries.
 *
 * A probe every minute fills the window with 1440 samples; a screen cannot draw that
 * usefully and the payload should not grow with the probe cadence. 200 newest samples
 * keep the last few hours visible and `truncated` tells the screen the window holds
 * more than it received.
 */
export const SERVICE_HEALTH_HISTORY_WINDOW_SECONDS = 86_400
export const SERVICE_HEALTH_HISTORY_LIMIT = 200

/**
 * The minimum sample count before a percentage is a measurement.
 *
 * Two samples can show 100% while the service was down a minute ago. Below this count
 * the window stays `unknown` and the percentage is null; the sample count still
 * travels so the screen can explain why.
 */
export const MIN_UPTIME_SAMPLES = 3

/** A stored probe row, reduced to the columns the Health tab reads. */
export type ServiceHealthProbeRow = {
    readonly checkedAt: Date | string
    readonly status: ServiceHealthProbeStatus
    readonly message: string
    readonly details: unknown
    readonly responseTime: number | null
    readonly environmentId?: string | null
}

/** One status bucket from the uptime aggregate query. */
export type ServiceHealthStatusCount = {
    readonly status: ServiceHealthProbeStatus
    readonly count: number
}

/** The stored alert configuration, without the webhook URL or email address. */
export type ServiceHealthConfigRow = {
    readonly alertOnFailure: boolean
    readonly alertWebhookUrl: string | null
    readonly alertEmail: string | null
}

/** Everything the history read contributes to the Health tab. */
export type ServiceHealthHistorySnapshot = {
    readonly history: ServiceHealthHistory
    readonly uptime: ServiceHealthUptime
    readonly lastProbe: ServiceHealthLastProbe | null
    readonly alerting: ServiceHealthAlerting | null
    /** Per-environment uptime; empty when no probe carried an environment id. */
    readonly environments: readonly ServiceHealthEnvironmentHistory[]
}

function iso(value: Date | string): string {
    return (value instanceof Date ? value : new Date(value)).toISOString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The HTTP status the check recorded, when the stored details are an object with an
 * integer `httpStatus`. A provider body, a string or an array is not a status: the
 * read answers null rather than guessing one.
 */
export function serviceHealthHttpStatusOf(details: unknown): number | null {
    if (!isRecord(details)) return null
    const status = details.httpStatus
    return typeof status === 'number' && Number.isInteger(status)
        ? status
        : null
}

export function toServiceHealthHistoryPoint(
    row: ServiceHealthProbeRow
): ServiceHealthHistoryPoint {
    return {
        at: iso(row.checkedAt),
        status: row.status,
        latencyMs: row.responseTime,
        httpStatus: serviceHealthHttpStatusOf(row.details),
        environmentId: row.environmentId ?? null,
    }
}

/**
 * The bounded series, oldest first.
 *
 * The query reads newest first so the LIMIT keeps the NEWEST samples, not the oldest;
 * the reversal happens once here. More than the limit proves the window is truncated,
 * and only the newest `SERVICE_HEALTH_HISTORY_LIMIT` rows are mapped.
 */
export function toServiceHealthHistory(
    rowsNewestFirst: readonly ServiceHealthProbeRow[]
): ServiceHealthHistory {
    const truncated = rowsNewestFirst.length > SERVICE_HEALTH_HISTORY_LIMIT
    const bounded = truncated
        ? rowsNewestFirst.slice(0, SERVICE_HEALTH_HISTORY_LIMIT)
        : rowsNewestFirst
    return {
        windowSeconds: SERVICE_HEALTH_HISTORY_WINDOW_SECONDS,
        points: [...bounded].reverse().map(toServiceHealthHistoryPoint),
        truncated,
    }
}

/** Healthy + unhealthy samples and their ratio; `starting`/`unknown` are not samples. */
export function toServiceHealthUptimeWindow(
    counts: readonly ServiceHealthStatusCount[]
): ServiceHealthUptimeWindow {
    let healthy = 0
    let unhealthy = 0
    for (const bucket of counts) {
        if (bucket.status === 'healthy') healthy += bucket.count
        else if (bucket.status === 'unhealthy') unhealthy += bucket.count
    }
    const samples = healthy + unhealthy
    if (samples < MIN_UPTIME_SAMPLES) {
        return { percentage: null, samples, state: 'unknown' }
    }
    return {
        percentage: Math.round((healthy / samples) * 1000) / 10,
        samples,
        state: 'known',
    }
}

export function toServiceHealthUptime(
    day: readonly ServiceHealthStatusCount[],
    week: readonly ServiceHealthStatusCount[],
    month: readonly ServiceHealthStatusCount[]
): ServiceHealthUptime {
    return {
        day: toServiceHealthUptimeWindow(day),
        week: toServiceHealthUptimeWindow(week),
        month: toServiceHealthUptimeWindow(month),
    }
}

export function toServiceHealthLastProbe(
    row: ServiceHealthProbeRow
): ServiceHealthLastProbe {
    return {
        observedAt: iso(row.checkedAt),
        status: row.status,
        latencyMs: row.responseTime,
        httpStatus: serviceHealthHttpStatusOf(row.details),
        message: row.message,
    }
}

/** One environment's raw contribution: its three window counts and newest probe. */
export type ServiceHealthEnvironmentInput = {
    readonly environmentId: string | null
    readonly environment: string | null
    readonly day: ServiceHealthStatusCount[]
    readonly week: ServiceHealthStatusCount[]
    readonly month: ServiceHealthStatusCount[]
    readonly lastProbe: ServiceHealthProbeRow | null
}

/**
 * Per-environment history, newest environment first.
 *
 * A service-scoped row (no environment id) is grouped under a null id only when
 * a name is known; otherwise it is not an environment and is dropped. The list
 * is sorted by name with the unnamed group last, so a screen does not reshuffle
 * between reads.
 */
export function toServiceHealthEnvironments(
    inputs: readonly ServiceHealthEnvironmentInput[]
): ServiceHealthEnvironmentHistory[] {
    return [...inputs]
        .filter(
            (input) =>
                input.environmentId !== null || input.environment !== null
        )
        .sort((left, right) =>
            (left.environment ?? '\uffff').localeCompare(
                right.environment ?? '\uffff'
            )
        )
        .map((input) => ({
            environmentId: input.environmentId,
            environment: input.environment,
            uptime: toServiceHealthUptime(input.day, input.week, input.month),
            lastProbe:
                input.lastProbe === null
                    ? null
                    : toServiceHealthLastProbe(input.lastProbe),
        }))
}

/**
 * The alert state, without echoing the target.
 *
 * A missing config row is null, not `enabled: false`: "the service stores no alert
 * configuration" and "alerts are switched off" are different facts. Only whether the
 * webhook and email are set travels; their values never leave this function.
 */
export function toServiceHealthAlerting(
    config: ServiceHealthConfigRow | null,
    lastFailureAt: Date | string | null,
    lastRecoveryAt: Date | string | null
): ServiceHealthAlerting | null {
    if (config === null) return null
    return {
        enabled: config.alertOnFailure,
        webhookConfigured: (config.alertWebhookUrl ?? '').trim() !== '',
        emailConfigured: (config.alertEmail ?? '').trim() !== '',
        lastFailureAt: lastFailureAt === null ? null : iso(lastFailureAt),
        lastRecoveryAt: lastRecoveryAt === null ? null : iso(lastRecoveryAt),
    }
}
