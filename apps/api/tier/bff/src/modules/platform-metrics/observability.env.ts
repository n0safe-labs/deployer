/**
 * Observability knobs, read from `process.env` with defaults.
 *
 * ── WHY THESE ARE NOT IN AN ENV PACKAGE ────────────────────────────────────
 * The sampler and the trace reader are BFF-local concerns: the runtime does not
 * know how often this BFF scrapes, and Tempo is reached by the console, not by
 * a service. Keeping the parse in one pure function lets a spec state a value
 * without touching the process environment.
 *
 * ── WHY INVALID VALUES FALL BACK, NOT THROW ────────────────────────────────
 * A typo in a deployment variable must not take the console down. A malformed
 * number is treated as absent, and a too-small interval is clamped to the
 * documented minimum so a misconfigured install cannot hammer the engine.
 */

/** The minimum scrape interval; a faster one buys nothing and costs the engine. */
export const MIN_SAMPLE_INTERVAL_MS = 5_000

/** Defaults, named so the service and the spec read the same numbers. */
export const OBSERVABILITY_ENV_DEFAULTS = {
    sampleIntervalMs: 30_000,
    rawRetentionHours: 48,
    rollupBucketSeconds: 300,
    rollupRetentionDays: 30,
    traceTimeoutMs: 2_500,
} as const

export type ObservabilityEnv = {
    /** Tempo base URL without a trailing slash; null when no backend is configured. */
    readonly traceQueryUrl: string | null
    readonly sampleIntervalMs: number
    readonly rawRetentionHours: number
    readonly rollupBucketSeconds: number
    readonly rollupRetentionDays: number
    readonly traceTimeoutMs: number
}

function textOf(value: string | undefined): string | null {
    if (value === undefined) return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

function numberOf(
    value: string | undefined,
    fallback: number,
    minimum: number
): number {
    if (value === undefined || value.trim().length === 0) return fallback
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return fallback
    return Math.max(minimum, Math.trunc(parsed))
}

function urlOf(value: string | undefined): string | null {
    const text = textOf(value)
    if (text === null) return null
    const stripped = text.replace(/\/+$/, '')
    return stripped.length === 0 ? null : stripped
}

/**
 * Parse one environment. `env` is a parameter, not `process.env` directly, so
 * a spec can state an invalid value and assert the fallback.
 */
export function parseObservabilityEnv(
    env: Readonly<Record<string, string | undefined>> = process.env
): ObservabilityEnv {
    return {
        traceQueryUrl: urlOf(env.OBSERVABILITY_TRACE_QUERY_URL),
        sampleIntervalMs: numberOf(
            env.OBSERVABILITY_SAMPLE_INTERVAL_MS,
            OBSERVABILITY_ENV_DEFAULTS.sampleIntervalMs,
            MIN_SAMPLE_INTERVAL_MS
        ),
        rawRetentionHours: numberOf(
            env.OBSERVABILITY_RAW_RETENTION_HOURS,
            OBSERVABILITY_ENV_DEFAULTS.rawRetentionHours,
            1
        ),
        rollupBucketSeconds: numberOf(
            env.OBSERVABILITY_ROLLUP_BUCKET_SECONDS,
            OBSERVABILITY_ENV_DEFAULTS.rollupBucketSeconds,
            10
        ),
        rollupRetentionDays: numberOf(
            env.OBSERVABILITY_ROLLUP_RETENTION_DAYS,
            OBSERVABILITY_ENV_DEFAULTS.rollupRetentionDays,
            1
        ),
        traceTimeoutMs: numberOf(
            env.OBSERVABILITY_TRACE_TIMEOUT_MS,
            OBSERVABILITY_ENV_DEFAULTS.traceTimeoutMs,
            1
        ),
    }
}

/** The current process's knobs, parsed on demand so a spec can set them first. */
export function readObservabilityEnv(): ObservabilityEnv {
    return parseObservabilityEnv(process.env)
}
