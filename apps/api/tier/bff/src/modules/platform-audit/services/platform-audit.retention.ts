import type { PlatformAuditRetentionSource } from '@deployer/bff-contracts'

/**
 * The platform-audit retention policy: a stored row first, the environment only as a fallback.
 *
 * ── WHY THE STORED ROW WINS ─────────────────────────────────────────────────
 * `PLATFORM_AUDIT_RETENTION_DAYS` was the first switch because there was one trail and one
 * process. An operator shortening a window must not need a deploy, and a second replica must
 * read the same answer. The variable remains for a fresh install with no row and for the first
 * boot after an upgrade; once a row exists, a stale variable is ignored rather than silently
 * overruling the operator.
 *
 * ── WHY A BAD STORED VALUE IS REPORTED, NOT CLAMPED ─────────────────────────
 * A row outside [7, 3650] is a configuration mistake. Clamping it would delete evidence on a
 * window nobody asked for; falling back to the environment would make the panel claim a value
 * the operator can see is wrong. The resolver returns `usable: false` plus a
 * `configurationError`, and the prune refuses with the same reason.
 *
 * ── WHY THE WINDOW IS BOUNDED ───────────────────────────────────────────────
 * A retention below a week turns a slow investigation into an unexplained gap, and a window over
 * ten years makes the "days" setting meaningless. The bounds are part of the status response so
 * the screen can show what it corrected against.
 */

/** The environment variable that bootstraps the window when no row exists. */
export const PLATFORM_AUDIT_RETENTION_ENV = 'PLATFORM_AUDIT_RETENTION_DAYS'

/** Below a week, an investigation can lose the events it needs before it starts. */
export const PLATFORM_AUDIT_RETENTION_MIN_DAYS = 7

/** Ten years: long enough for any policy, short enough that the setting stays a bound. */
export const PLATFORM_AUDIT_RETENTION_MAX_DAYS = 3_650

/** One prune never deletes more than this many rows; another call can continue the prefix. */
export const PLATFORM_AUDIT_PRUNE_ROW_CAP = 10_000

/** The scope this module reads and writes; the other two are owned by their services. */
export const PLATFORM_AUDIT_RETENTION_SCOPE = 'platform_audit' as const

const DAY_MS = 86_400_000

/** The policy row fields the resolver needs; the repository's row is structurally wider. */
export type StoredRetentionPolicy = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
}

/** The policy as the retention status and a prune both need it. */
export type PlatformAuditRetentionConfig = {
    /** True when the variable is present at all, even when its value is unusable. */
    readonly enabled: boolean
    /** True when the value parses and sits inside the minimum/maximum window. */
    readonly usable: boolean
    /** The parsed day count, or null when disabled or invalid. */
    readonly retentionDays: number | null
    /** The cutoff a prune would use right now, or null when retention is unusable. */
    readonly cutoff: Date | null
    /** Why a configured value is unusable, or null when it is valid/disabled. */
    readonly configurationError: string | null
}

/** The env-only fallback, used when no policy row exists. */
export type EnvironmentRetentionConfig = PlatformAuditRetentionConfig

/** The effective policy plus where it came from and the stored row cap. */
export type ResolvedPlatformAuditRetention = PlatformAuditRetentionConfig & {
    readonly source: PlatformAuditRetentionSource
    /** The stored row cap, when a policy row exists; the platform audit does not use one. */
    readonly maxRows: number | null
}

const WHOLE_NUMBER_ERROR = `${PLATFORM_AUDIT_RETENTION_ENV} must be a whole number of days.`
const TOO_SMALL_ERROR = `${PLATFORM_AUDIT_RETENTION_ENV} must be at least ${String(PLATFORM_AUDIT_RETENTION_MIN_DAYS)} days.`
const TOO_LARGE_ERROR = `${PLATFORM_AUDIT_RETENTION_ENV} must be at most ${String(PLATFORM_AUDIT_RETENTION_MAX_DAYS)} days.`

function unusable(configurationError: string): PlatformAuditRetentionConfig {
    return {
        enabled: true,
        usable: false,
        retentionDays: null,
        cutoff: null,
        configurationError,
    }
}

function disabled(): PlatformAuditRetentionConfig {
    return {
        enabled: false,
        usable: false,
        retentionDays: null,
        cutoff: null,
        configurationError: null,
    }
}

/**
 * Parse the retention setting.
 *
 * `enabled` is "the variable exists", not "the variable is valid": a typo is a configuration
 * error the panel shows, while the recorder keeps writing. A blank value is present and therefore
 * an error rather than an accidental disable.
 */
export function readPlatformAuditRetentionConfig(
    env: Readonly<Record<string, string | undefined>> = process.env,
    now: Date = new Date()
): PlatformAuditRetentionConfig {
    const raw = env[PLATFORM_AUDIT_RETENTION_ENV]
    if (raw === undefined) return disabled()

    const value = raw.trim()
    if (!/^-?\d+$/.test(value)) return unusable(WHOLE_NUMBER_ERROR)

    const days = Number(value)
    if (!Number.isSafeInteger(days)) return unusable(WHOLE_NUMBER_ERROR)
    if (days < PLATFORM_AUDIT_RETENTION_MIN_DAYS)
        return unusable(TOO_SMALL_ERROR)
    if (days > PLATFORM_AUDIT_RETENTION_MAX_DAYS)
        return unusable(TOO_LARGE_ERROR)

    return {
        enabled: true,
        usable: true,
        retentionDays: days,
        cutoff: new Date(now.getTime() - days * DAY_MS),
        configurationError: null,
    }
}

/** A stored value's error message names the row, not the environment variable. */
function policyError(message: string): string {
    return `retention_policies.platform_audit: ${message}`
}

function fromPolicy(
    policy: StoredRetentionPolicy,
    now: Date
): ResolvedPlatformAuditRetention {
    if (!policy.enabled) {
        return {
            ...disabled(),
            source: 'disabled',
            maxRows: policy.maxRows,
        }
    }

    const days = policy.retentionDays
    if (!Number.isSafeInteger(days) || !Number.isFinite(days)) {
        return {
            ...unusable(policyError('retention_days must be a whole number.')),
            source: 'policy',
            maxRows: policy.maxRows,
        }
    }
    if (days < PLATFORM_AUDIT_RETENTION_MIN_DAYS) {
        return {
            ...unusable(
                policyError(
                    `retention_days must be at least ${String(PLATFORM_AUDIT_RETENTION_MIN_DAYS)} days.`
                )
            ),
            source: 'policy',
            maxRows: policy.maxRows,
        }
    }
    if (days > PLATFORM_AUDIT_RETENTION_MAX_DAYS) {
        return {
            ...unusable(
                policyError(
                    `retention_days must be at most ${String(PLATFORM_AUDIT_RETENTION_MAX_DAYS)} days.`
                )
            ),
            source: 'policy',
            maxRows: policy.maxRows,
        }
    }

    return {
        enabled: true,
        usable: true,
        retentionDays: days,
        cutoff: new Date(now.getTime() - days * DAY_MS),
        configurationError: null,
        source: 'policy',
        maxRows: policy.maxRows,
    }
}

/**
 * Resolve the effective platform-audit window: a stored row first, the environment only when
 * the row is absent.
 *
 * A stored row is authoritative even when it is invalid. Falling through to a stale environment
 * value on a typo would make "I changed the policy" look like it had no effect, which is exactly
 * the confusion the configuration error exists to prevent.
 */
export function resolvePlatformAuditRetention(input: {
    readonly policy: StoredRetentionPolicy | null
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: Date
}): ResolvedPlatformAuditRetention {
    const now = input.now ?? new Date()
    if (input.policy !== null) return fromPolicy(input.policy, now)

    const env = input.env ?? process.env
    const config = readPlatformAuditRetentionConfig(env, now)
    return {
        ...config,
        source:
            env[PLATFORM_AUDIT_RETENTION_ENV] === undefined
                ? 'disabled'
                : 'environment',
        maxRows: null,
    }
}
