import {
    REQUEST_EVENT_MAX_ROWS,
    REQUEST_EVENT_RETENTION_DAYS,
} from './requests.types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Same bounds the BFF enforces for day-based scopes. */
export const REQUEST_EVENT_RETENTION_MIN_DAYS = 1
export const REQUEST_EVENT_RETENTION_MAX_DAYS = 3_650

/** The oldest instant the bounded store keeps. Everything before it is pruned. */
export function retentionCutoff(
    now: Date,
    days: number = REQUEST_EVENT_RETENTION_DAYS
): Date {
    return new Date(now.getTime() - days * DAY_MS)
}

/** The policy row fields the resolver needs; the repository's row is structurally wider. */
export type StoredRequestRetentionPolicy = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly retentionHours: number | null
    readonly maxRows: number | null
}

export type RequestRetentionSource = 'policy' | 'default'

/** The resolved `request_events` retention: effective values plus why they are what they are. */
export type RequestRetentionResolution = {
    /** False parks pruning without deleting the configured window. */
    readonly enabled: boolean
    /** False means the stored row is malformed; pruning must not guess a window. */
    readonly usable: boolean
    /** Null when disabled or unusable; otherwise the stored whole-day window. */
    readonly retentionDays: number | null
    /** Hard row cap; defaults to REQUEST_EVENT_MAX_ROWS when absent or not a positive integer. */
    readonly maxRows: number
    readonly source: RequestRetentionSource
    /** Why a stored row was unusable, or null when accepted. */
    readonly configurationError: string | null
}

function resolveMaxRows(raw: unknown): number {
    return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0
        ? raw
        : REQUEST_EVENT_MAX_ROWS
}

/**
 * Resolve the `retention_policies.request_events` row.
 *
 * A missing row uses the documented 7-day / 20k-row default. A stored row wins;
 * an invalid stored row is reported as unusable rather than clamped, and the
 * caller must skip pruning instead of guessing.
 */
export function resolveRequestRetention(
    policy: StoredRequestRetentionPolicy | null
): RequestRetentionResolution {
    if (policy === null) {
        return {
            enabled: true,
            usable: true,
            retentionDays: REQUEST_EVENT_RETENTION_DAYS,
            maxRows: REQUEST_EVENT_MAX_ROWS,
            source: 'default',
            configurationError: null,
        }
    }

    const maxRows = resolveMaxRows(policy.maxRows)
    if (!policy.enabled) {
        return {
            enabled: false,
            usable: true,
            retentionDays: null,
            maxRows,
            source: 'policy',
            configurationError: null,
        }
    }

    const daysValid =
        Number.isSafeInteger(policy.retentionDays) &&
        policy.retentionDays >= REQUEST_EVENT_RETENTION_MIN_DAYS &&
        policy.retentionDays <= REQUEST_EVENT_RETENTION_MAX_DAYS
    const hasHours = (policy.retentionHours ?? null) !== null
    if (!daysValid || hasHours) {
        const message = !daysValid
            ? `retention_days must be a whole number in [${String(REQUEST_EVENT_RETENTION_MIN_DAYS)}, ${String(REQUEST_EVENT_RETENTION_MAX_DAYS)}].`
            : 'retention_hours is only supported for metric_samples.'
        return {
            enabled: true,
            usable: false,
            retentionDays: null,
            maxRows,
            source: 'policy',
            configurationError: `retention_policies.request_events: ${message}`,
        }
    }

    return {
        enabled: true,
        usable: true,
        retentionDays: policy.retentionDays,
        maxRows,
        source: 'policy',
        configurationError: null,
    }
}

export type RequestPrunePlan = {
    /** True only when the resolved policy permits deletion. */
    readonly enabled: boolean
    /** Age cutoff to delete before, or null when pruning is skipped. */
    readonly cutoff: Date | null
    /** Keep at most this many newest rows when pruning runs. */
    readonly maxRows: number
}

/**
 * The delete plan for one prune.
 *
 * A disabled policy parks every delete, including the row cap, so an operator
 * can freeze the store without losing configured values. An unusable policy
 * also deletes nothing: never clamp or guess a malformed window.
 */
export function requestPrunePlan(
    now: Date,
    resolution: RequestRetentionResolution
): RequestPrunePlan {
    if (
        !resolution.enabled ||
        !resolution.usable ||
        resolution.retentionDays === null
    ) {
        return {
            enabled: false,
            cutoff: null,
            maxRows: resolution.maxRows,
        }
    }
    return {
        enabled: true,
        cutoff: retentionCutoff(now, resolution.retentionDays),
        maxRows: resolution.maxRows,
    }
}
