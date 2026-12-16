import type { RetentionPolicyRow } from '@deployer/schema/global/platform/retention'

/**
 * The retention scopes BFF manual/scheduled enforcement covers.
 *
 * The BFF owns platform audit and the store tables; `auth_audit` is delegated to
 * identity through `IdentityReadsPort`, and `runtime_logs` has no owner port
 * exposed to the BFF yet, so its run is recorded as degraded with no fake counts.
 */
export const BFF_RETENTION_SCOPES = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
] as const

export type BffRetentionScope = (typeof BFF_RETENTION_SCOPES)[number]

export const PRUNABLE_RETENTION_SCOPES = [
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
] as const

export type PrunableRetentionScope = (typeof PRUNABLE_RETENTION_SCOPES)[number]

export type DayRetentionScope =
    'docker_activity' | 'request_events' | 'log_drain_deliveries'

export const RETENTION_SCOPE_TARGET_TABLE: Readonly<
    Record<PrunableRetentionScope, string>
> = {
    metric_samples: 'metric_samples',
    metric_rollups: 'metric_rollups',
    docker_activity: 'docker_runtime_activities',
    request_events: 'request_events',
    log_drain_deliveries: 'log_drain_deliveries',
}

/** Documented fallback for scopes without an environment override. */
export const DAY_RETENTION_DEFAULT_DAYS = 7
export const DAY_RETENTION_MIN_DAYS = 1
export const DAY_RETENTION_MAX_DAYS = 3_650

export type ResolvedDayRetention = {
    readonly enabled: boolean
    readonly usable: boolean
    readonly retentionDays: number | null
    readonly configurationError: string | null
}

/** Resolve a day-based BFF scope: stored row first, 7-day default when absent. */
export function resolveDayRetentionScope(input: {
    readonly scope: DayRetentionScope
    readonly policy: Pick<
        RetentionPolicyRow,
        'enabled' | 'retentionDays' | 'retentionHours'
    > | null
}): ResolvedDayRetention {
    const { scope, policy } = input
    if (policy === null) {
        return {
            enabled: true,
            usable: true,
            retentionDays: DAY_RETENTION_DEFAULT_DAYS,
            configurationError: null,
        }
    }
    if (!policy.enabled) {
        return {
            enabled: false,
            usable: true,
            retentionDays: null,
            configurationError: null,
        }
    }
    const daysValid =
        Number.isSafeInteger(policy.retentionDays) &&
        policy.retentionDays >= DAY_RETENTION_MIN_DAYS &&
        policy.retentionDays <= DAY_RETENTION_MAX_DAYS
    if (!daysValid || (policy.retentionHours ?? null) !== null) {
        const message = !daysValid
            ? `retention_days must be a whole number in [${String(DAY_RETENTION_MIN_DAYS)}, ${String(DAY_RETENTION_MAX_DAYS)}].`
            : 'retention_hours is only supported for metric_samples.'
        return {
            enabled: true,
            usable: false,
            retentionDays: null,
            configurationError: `retention_policies.${scope}: ${message}`,
        }
    }
    return {
        enabled: true,
        usable: true,
        retentionDays: policy.retentionDays,
        configurationError: null,
    }
}

const ERROR_CHAIN_KEYS = ['cause', 'originalError', 'error'] as const

/**
 * PostgreSQL undefined-table (42P01) detection through any nested cause, or a
 * message that names the expected relation as missing.
 */
export function isMissingRelationFailure(
    error: unknown,
    tableName: string
): boolean {
    const queue: unknown[] = [error]
    const visited = new Set<unknown>()
    while (queue.length > 0) {
        const current = queue.shift()
        if (current == null || visited.has(current)) continue
        visited.add(current)
        if (
            typeof current === 'object' &&
            'code' in current &&
            (current as { readonly code?: unknown }).code === '42P01'
        ) {
            return true
        }
        const message =
            current instanceof Error
                ? current.message
                : typeof current === 'string'
                  ? current
                  : ''
        const lowered = message.toLowerCase()
        if (lowered.includes('42p01')) return true
        if (
            lowered.includes(tableName.toLowerCase()) &&
            lowered.includes('does not exist')
        ) {
            return true
        }
        if (typeof current === 'object') {
            for (const key of ERROR_CHAIN_KEYS) {
                const next = (current as Record<string, unknown>)[key]
                if (next !== undefined) queue.push(next)
            }
        }
    }
    return false
}
