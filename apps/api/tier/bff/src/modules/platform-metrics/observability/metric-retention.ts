import { OBSERVABILITY_ENV_DEFAULTS } from './observability.env'

/**
 * Metric retention resolution shared by the metric store and the BFF retention
 * enforcement worker.
 *
 * ── STORED ROW WINS, ENVIRONMENT IS FALLBACK ONLY ──────────────────────────
 * When a `retention_policies` row exists for `metric_samples` or
 * `metric_rollups`, it is authoritative. `OBSERVABILITY_RAW_RETENTION_HOURS`
 * and `OBSERVABILITY_ROLLUP_RETENTION_DAYS` are read only when the row is
 * absent; their defaults are 48 h and 30 days. A malformed stored row reports
 * `configurationError` and uses the safe default rather than silently clamping
 * or falling back to the environment.
 *
 * ── HOURS VS DAYS ──────────────────────────────────────────────────────────
 * `metric_samples` prefers `retentionHours` when present, otherwise
 * `retentionDays * 24`. `metric_rollups` uses `retentionDays`; a stray
 * `retentionHours` on that row is a configuration error.
 */

export const METRIC_SAMPLES_RETENTION_SCOPE = 'metric_samples' as const
export const METRIC_ROLLUPS_RETENTION_SCOPE = 'metric_rollups' as const

export type MetricRetentionScope =
    | typeof METRIC_SAMPLES_RETENTION_SCOPE
    | typeof METRIC_ROLLUPS_RETENTION_SCOPE

export const METRIC_RAW_RETENTION_ENV = 'OBSERVABILITY_RAW_RETENTION_HOURS'
export const METRIC_ROLLUP_RETENTION_ENV = 'OBSERVABILITY_ROLLUP_RETENTION_DAYS'

export const METRIC_RAW_RETENTION_MIN_HOURS = 1
export const METRIC_RAW_RETENTION_MAX_HOURS = 720
export const METRIC_ROLLUP_RETENTION_MIN_DAYS = 1
export const METRIC_ROLLUP_RETENTION_MAX_DAYS = 3_650

export const METRIC_RAW_RETENTION_DEFAULT_HOURS =
    OBSERVABILITY_ENV_DEFAULTS.rawRetentionHours
export const METRIC_ROLLUP_RETENTION_DEFAULT_DAYS =
    OBSERVABILITY_ENV_DEFAULTS.rollupRetentionDays

export type MetricRetentionSource = 'policy' | 'environment' | 'default'

/** The row fields the resolver needs; the repository's row is structurally wider. */
export type StoredMetricRetentionPolicy = {
    readonly enabled: boolean
    readonly retentionDays: number
    readonly retentionHours?: number | null
}

export type ResolvedMetricScopeRetention = {
    readonly scope: MetricRetentionScope
    readonly unit: 'hours' | 'days'
    /** False when a stored row is parked; prune/enforcement must skip. */
    readonly enabled: boolean
    /** Effective value (policy, env fallback or safe default). */
    readonly value: number
    readonly source: MetricRetentionSource
    /** False when the stored row is invalid. */
    readonly usable: boolean
    readonly configurationError: string | null
}

export type ResolvedMetricRetention = {
    readonly raw: ResolvedMetricScopeRetention
    readonly rollup: ResolvedMetricScopeRetention
    /** First configuration error across raw/rollup, or null. */
    readonly configurationError: string | null
}

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS

function policyError(scope: MetricRetentionScope, message: string): string {
    return `retention_policies.${scope}: ${message}`
}

function wholeNumberInRange(
    value: unknown,
    minimum: number,
    maximum: number
): boolean {
    return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= minimum &&
        value <= maximum
    )
}

function parseEnvValue(raw: string | undefined): number | null {
    if (raw === undefined) return null
    const value = raw.trim()
    if (!/^\d+$/.test(value)) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null
}

function fallback(
    scope: MetricRetentionScope,
    unit: 'hours' | 'days',
    envName: string,
    env: Readonly<Record<string, string | undefined>>,
    defaultValue: number
): ResolvedMetricScopeRetention {
    const fromEnv = parseEnvValue(env[envName])
    return {
        scope,
        unit,
        enabled: true,
        value: fromEnv ?? defaultValue,
        source: fromEnv === null ? 'default' : 'environment',
        usable: true,
        configurationError: null,
    }
}

export function resolveMetricSamplesRetention(input: {
    readonly policy: StoredMetricRetentionPolicy | null
    readonly env?: Readonly<Record<string, string | undefined>>
}): ResolvedMetricScopeRetention {
    const scope = METRIC_SAMPLES_RETENTION_SCOPE
    const env = input.env ?? process.env
    const policy = input.policy
    if (policy === null) {
        return fallback(
            scope,
            'hours',
            METRIC_RAW_RETENTION_ENV,
            env,
            METRIC_RAW_RETENTION_DEFAULT_HOURS
        )
    }

    const daysValid = wholeNumberInRange(
        policy.retentionDays,
        METRIC_ROLLUP_RETENTION_MIN_DAYS,
        METRIC_ROLLUP_RETENTION_MAX_DAYS
    )
    const hours = policy.retentionHours ?? null
    const hoursValid =
        hours === null ||
        wholeNumberInRange(
            hours,
            METRIC_RAW_RETENTION_MIN_HOURS,
            METRIC_RAW_RETENTION_MAX_HOURS
        )

    if (!daysValid || !hoursValid) {
        const message = !daysValid
            ? `retention_days must be a whole number in [${String(METRIC_ROLLUP_RETENTION_MIN_DAYS)}, ${String(METRIC_ROLLUP_RETENTION_MAX_DAYS)}].`
            : `retention_hours must be a whole number in [${String(METRIC_RAW_RETENTION_MIN_HOURS)}, ${String(METRIC_RAW_RETENTION_MAX_HOURS)}].`
        return {
            scope,
            unit: 'hours',
            enabled: policy.enabled,
            value: METRIC_RAW_RETENTION_DEFAULT_HOURS,
            source: 'policy',
            usable: false,
            configurationError: policyError(scope, message),
        }
    }

    return {
        scope,
        unit: 'hours',
        enabled: policy.enabled,
        value: hours ?? policy.retentionDays * 24,
        source: 'policy',
        usable: true,
        configurationError: null,
    }
}

export function resolveMetricRollupsRetention(input: {
    readonly policy: StoredMetricRetentionPolicy | null
    readonly env?: Readonly<Record<string, string | undefined>>
}): ResolvedMetricScopeRetention {
    const scope = METRIC_ROLLUPS_RETENTION_SCOPE
    const env = input.env ?? process.env
    const policy = input.policy
    if (policy === null) {
        return fallback(
            scope,
            'days',
            METRIC_ROLLUP_RETENTION_ENV,
            env,
            METRIC_ROLLUP_RETENTION_DEFAULT_DAYS
        )
    }

    const daysValid = wholeNumberInRange(
        policy.retentionDays,
        METRIC_ROLLUP_RETENTION_MIN_DAYS,
        METRIC_ROLLUP_RETENTION_MAX_DAYS
    )
    if (!daysValid || (policy.retentionHours ?? null) !== null) {
        const message = !daysValid
            ? `retention_days must be a whole number in [${String(METRIC_ROLLUP_RETENTION_MIN_DAYS)}, ${String(METRIC_ROLLUP_RETENTION_MAX_DAYS)}].`
            : 'retention_hours is only supported for metric_samples.'
        return {
            scope,
            unit: 'days',
            enabled: policy.enabled,
            value: METRIC_ROLLUP_RETENTION_DEFAULT_DAYS,
            source: 'policy',
            usable: false,
            configurationError: policyError(scope, message),
        }
    }

    return {
        scope,
        unit: 'days',
        enabled: policy.enabled,
        value: policy.retentionDays,
        source: 'policy',
        usable: true,
        configurationError: null,
    }
}

export function resolveMetricRetention(input: {
    readonly samplePolicy?: StoredMetricRetentionPolicy | null
    readonly rollupPolicy?: StoredMetricRetentionPolicy | null
    readonly env?: Readonly<Record<string, string | undefined>>
}): ResolvedMetricRetention {
    const env = input.env ?? process.env
    const raw = resolveMetricSamplesRetention({
        policy: input.samplePolicy ?? null,
        env,
    })
    const rollup = resolveMetricRollupsRetention({
        policy: input.rollupPolicy ?? null,
        env,
    })
    return {
        raw,
        rollup,
        configurationError: raw.configurationError ?? rollup.configurationError,
    }
}

/** The cutoff a prune/query uses for a resolved metric retention value. */
export function metricRetentionCutoff(
    resolved: Pick<ResolvedMetricScopeRetention, 'unit' | 'value'>,
    now: Date
): Date {
    const windowMs = resolved.unit === 'hours' ? HOUR_MS : DAY_MS
    return new Date(now.getTime() - resolved.value * windowMs)
}
