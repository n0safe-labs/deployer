/**
 * The auth-audit retention window, resolved from the stored policy row.
 *
 * ── WHY NO ENVIRONMENT FALLBACK ─────────────────────────────────────────────
 * The migration seeds one `auth_audit` row, so "no row" means the policy was
 * deliberately removed, not that the service has never been configured. An
 * environment variable here would make a missing row ambiguous; the resolver
 * treats it as disabled and the scheduler records that decision.
 *
 * ── WHY A BAD VALUE IS NOT CLAMPED ──────────────────────────────────────────
 * The bounds exist to stop a typo from deleting evidence. A stored value
 * outside them is reported as a configuration error and the run is recorded as
 * failed; the old window is not silently replaced by the environment or by a
 * guessed value.
 */

export const AUTH_AUDIT_RETENTION_MIN_DAYS = 7
export const AUTH_AUDIT_RETENTION_MAX_DAYS = 3_650

/** One auth-audit prune deletes at most this many rows; the next tick continues. */
export const AUTH_AUDIT_PRUNE_ROW_CAP = 10_000

const DAY_MS = 86_400_000

/** The policy row fields the resolver needs. */
export type StoredAuthAuditRetention = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly retentionHours?: number | null
}

export type AuthAuditRetentionResolution = {
    readonly enabled: boolean
    readonly usable: boolean
    readonly days: number | null
    readonly cutoff: Date | null
    readonly configurationError: string | null
}

function unusable(configurationError: string): AuthAuditRetentionResolution {
    return {
        enabled: true,
        usable: false,
        days: null,
        cutoff: null,
        configurationError,
    }
}

export function resolveAuthAuditRetention(
    policy: StoredAuthAuditRetention | null,
    now: Date
): AuthAuditRetentionResolution {
    if (policy === null) {
        return {
            enabled: false,
            usable: false,
            days: null,
            cutoff: null,
            configurationError: null,
        }
    }
    if (!policy.enabled) {
        return {
            enabled: false,
            usable: false,
            days: null,
            cutoff: null,
            configurationError: null,
        }
    }

    const days = policy.retentionDays
    if (!Number.isSafeInteger(days)) {
        return unusable(
            'retention_policies.auth_audit.retention_days must be a whole number of days.'
        )
    }
    if (days < AUTH_AUDIT_RETENTION_MIN_DAYS) {
        return unusable(
            `retention_policies.auth_audit.retention_days must be at least ${String(AUTH_AUDIT_RETENTION_MIN_DAYS)} days.`
        )
    }
    if (days > AUTH_AUDIT_RETENTION_MAX_DAYS) {
        return unusable(
            `retention_policies.auth_audit.retention_days must be at most ${String(AUTH_AUDIT_RETENTION_MAX_DAYS)} days.`
        )
    }
    if (policy.retentionHours !== null && policy.retentionHours !== undefined) {
        return unusable(
            'retention_policies.auth_audit.retention_hours is not supported.'
        )
    }

    return {
        enabled: true,
        usable: true,
        days,
        cutoff: new Date(now.getTime() - days * DAY_MS),
        configurationError: null,
    }
}
