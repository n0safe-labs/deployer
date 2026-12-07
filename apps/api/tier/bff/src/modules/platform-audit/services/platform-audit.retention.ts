/**
 * The retention policy, read from the process environment on every request.
 *
 * ── WHY THE VALUE IS READ, NOT CACHED ───────────────────────────────────────
 * An operator changes `PLATFORM_AUDIT_RETENTION_DAYS` and expects the retention panel to say
 * so without a restart. Reading it at the call site also means the status endpoint can report a
 * typo as `configurationError` instead of refusing to boot: a broken retention value must not
 * stop the audit log from recording.
 *
 * ── WHY THE WINDOW IS BOUNDED ───────────────────────────────────────────────
 * A retention below a week turns a slow investigation into an unexplained gap, and a window over
 * ten years makes the "days" setting meaningless. The bounds are part of the status response so
 * the screen can show what it corrected against.
 */

/** The one variable that enables retention; unset (or absent on the process) means disabled. */
export const PLATFORM_AUDIT_RETENTION_ENV = 'PLATFORM_AUDIT_RETENTION_DAYS'

/** Below a week, an investigation can lose the events it needs before it starts. */
export const PLATFORM_AUDIT_RETENTION_MIN_DAYS = 7

/** Ten years: long enough for any policy, short enough that the setting stays a bound. */
export const PLATFORM_AUDIT_RETENTION_MAX_DAYS = 3_650

/** One prune never deletes more than this many rows; another call can continue the prefix. */
export const PLATFORM_AUDIT_PRUNE_ROW_CAP = 10_000

const DAY_MS = 86_400_000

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
    if (raw === undefined) {
        return {
            enabled: false,
            usable: false,
            retentionDays: null,
            cutoff: null,
            configurationError: null,
        }
    }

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
