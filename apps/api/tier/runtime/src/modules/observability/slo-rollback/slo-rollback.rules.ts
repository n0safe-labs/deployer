import type {
    SloRollbackComparator,
    SloRollbackObjective,
    SloRollbackOutcome,
    SloRollbackWindow,
    SloRollbackWindowStats,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'

/** Defaults and bounds mirrored by the contract and the migration checks. */
export const SLO_ROLLBACK_DEFAULT_COOLDOWN_SECONDS = 1_800
export const SLO_ROLLBACK_DEFAULT_MIN_REQUESTS = 50
export const SLO_ROLLBACK_MAX_ROLLBACKS_PER_DEPLOYMENT = 1 as const
export const SLO_ROLLBACK_MAX_WINDOWS = 4
export const SLO_ROLLBACK_MAX_WINDOW_SECONDS = 2_592_000
export const SLO_ROLLBACK_MIN_WINDOW_SECONDS = 60
export const SLO_ROLLBACK_MAX_COOLDOWN_SECONDS = 604_800

export const SLO_ROLLBACK_DEFAULT_INTERVAL_MS = 60_000
export const SLO_ROLLBACK_DEFAULT_BATCH_LIMIT = 100

export type SloRollbackWorkerConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly limit: number
}

function envText(value: string | undefined): string | undefined {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function envPositiveInt(value: string | undefined, fallback: number): number {
    const raw = envText(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Env-configurable schedule for the lifecycle worker. */
export function resolveSloRollbackWorkerConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): SloRollbackWorkerConfig {
    return {
        enabled:
            envText(env.OBSERVABILITY_SLO_ROLLBACK_ENABLED)?.toLowerCase() !==
            'false',
        intervalMs: envPositiveInt(
            env.OBSERVABILITY_SLO_ROLLBACK_INTERVAL_MS,
            SLO_ROLLBACK_DEFAULT_INTERVAL_MS
        ),
        limit: envPositiveInt(
            env.OBSERVABILITY_SLO_ROLLBACK_LIMIT,
            SLO_ROLLBACK_DEFAULT_BATCH_LIMIT
        ),
    }
}

export type SloRollbackPolicyConfigInput = {
    readonly enabled: boolean
    readonly objective: SloRollbackObjective
    readonly windows: readonly SloRollbackWindow[]
    readonly cooldownSeconds: number
    readonly minRequests: number
    readonly maxRollbacksPerDeployment: number
}

const COMPARATORS: readonly SloRollbackComparator[] = ['lte', 'gte', 'lt', 'gt']

/**
 * Semantic policy validation used by the service (the contract validates the
 * wire shape too). Returns a sentence on the first violation, null when valid.
 */
export function validateSloRollbackPolicyConfig(
    input: SloRollbackPolicyConfigInput
): string | null {
    if (typeof input.enabled !== 'boolean') {
        return 'enabled must be a boolean'
    }
    const rawObjective: unknown = input.objective
    if (typeof rawObjective !== 'object' || rawObjective === null) {
        return 'objective is required'
    }
    const objective = input.objective
    if (
        typeof objective.metric !== 'string' ||
        objective.metric.trim().length === 0 ||
        objective.metric.trim().length > 200
    ) {
        return 'objective.metric must be 1-200 characters'
    }
    if (!COMPARATORS.includes(objective.comparator)) {
        return `objective.comparator must be one of ${COMPARATORS.join(', ')}`
    }
    if (
        typeof objective.threshold !== 'number' ||
        !Number.isFinite(objective.threshold)
    ) {
        return 'objective.threshold must be a finite number'
    }
    if (
        typeof objective.target !== 'number' ||
        !Number.isFinite(objective.target) ||
        objective.target <= 0 ||
        objective.target >= 1
    ) {
        return 'objective.target must be greater than 0 and less than 1'
    }
    const rawWindows: unknown = input.windows
    if (!Array.isArray(rawWindows)) {
        return 'windows must be an array'
    }
    const windows = input.windows
    if (
        windows.length < 1 ||
        windows.length > SLO_ROLLBACK_MAX_WINDOWS
    ) {
        return `windows must contain between 1 and ${String(SLO_ROLLBACK_MAX_WINDOWS)} entries`
    }
    const seen = new Set<number>()
    for (const [index, window] of windows.entries()) {
        if (
            !Number.isInteger(window.windowSeconds) ||
            window.windowSeconds < SLO_ROLLBACK_MIN_WINDOW_SECONDS ||
            window.windowSeconds > SLO_ROLLBACK_MAX_WINDOW_SECONDS
        ) {
            return `windows[${String(index)}].windowSeconds must be an integer between ${String(SLO_ROLLBACK_MIN_WINDOW_SECONDS)} and ${String(SLO_ROLLBACK_MAX_WINDOW_SECONDS)}`
        }
        if (seen.has(window.windowSeconds)) {
            return 'windowSeconds must be unique within a policy'
        }
        seen.add(window.windowSeconds)
        if (
            typeof window.burnRateThreshold !== 'number' ||
            !Number.isFinite(window.burnRateThreshold) ||
            window.burnRateThreshold <= 0 ||
            window.burnRateThreshold > 1_000_000
        ) {
            return `windows[${String(index)}].burnRateThreshold must be positive and finite`
        }
    }
    if (
        !Number.isInteger(input.cooldownSeconds) ||
        input.cooldownSeconds < 0 ||
        input.cooldownSeconds > SLO_ROLLBACK_MAX_COOLDOWN_SECONDS
    ) {
        return `cooldownSeconds must be an integer between 0 and ${String(SLO_ROLLBACK_MAX_COOLDOWN_SECONDS)}`
    }
    if (!Number.isInteger(input.minRequests) || input.minRequests < 1) {
        return 'minRequests must be an integer >= 1'
    }
    if (input.maxRollbacksPerDeployment !== 1) {
        return 'maxRollbacksPerDeployment must be 1'
    }
    return null
}

/** Whether one real metric sample counts as good for the objective. */
export function isGoodSample(
    value: number,
    comparator: SloRollbackComparator,
    threshold: number
): boolean {
    switch (comparator) {
        case 'lte':
            return value <= threshold
        case 'gte':
            return value >= threshold
        case 'lt':
            return value < threshold
        case 'gt':
            return value > threshold
    }
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/**
 * Bad ratio ÷ allowed bad ratio, reimplemented from the platform SLO model
 * (no BFF import). Null with no samples — a missing source is unknown, not a
 * healthy zero. `target` is the SLO good ratio; `target <= 0` or `>= 1` is
 * refused by policy validation, the guard here still avoids dividing by zero.
 */
export function sloRollbackBurnRate(input: {
    readonly samples: number
    readonly good: number
    readonly target: number
}): number | null {
    if (!Number.isFinite(input.samples) || input.samples <= 0) return null
    const good = Math.min(
        input.samples,
        Math.max(0, Number.isFinite(input.good) ? input.good : 0)
    )
    const badRatio = 1 - good / input.samples
    const allowedBadRatio = 1 - input.target
    if (allowedBadRatio <= 0) return badRatio === 0 ? 0 : null
    return round3(Math.max(0, badRatio / allowedBadRatio))
}

export type SloRollbackWindowObservation = {
    readonly windowSeconds: number
    readonly samples: number
    readonly good: number
}

export type SloRollbackEvaluationDecision =
    'insufficient_data' | 'min_requests_not_met' | 'no_breach' | 'breach'

export type SloRollbackBurnEvaluation = {
    readonly decision: SloRollbackEvaluationDecision
    readonly windows: readonly SloRollbackWindowStats[]
    readonly reason: string | null
}

/**
 * Pure multi-window burn evaluation over real sample counts.
 *
 * A window is eligible only when it has at least `minRequests` samples; an
 * ineligible window is reported but can never trigger a rollback. A breach is
 * any eligible window whose burn rate is at or above its threshold. Zero
 * samples in every window is `insufficient_data`; samples in the windows but
 * none eligible is `min_requests_not_met`.
 */
export function evaluateSloRollbackWindows(input: {
    readonly objective: SloRollbackObjective
    readonly windows: readonly SloRollbackWindow[]
    readonly observations: readonly SloRollbackWindowObservation[]
    readonly minRequests: number
}): SloRollbackBurnEvaluation {
    const bySeconds = new Map(
        input.observations.map((observation) => [
            observation.windowSeconds,
            observation,
        ])
    )
    const stats: SloRollbackWindowStats[] = input.windows.map((window) => {
        const observed = bySeconds.get(window.windowSeconds)
        const samples = Math.max(0, Math.trunc(observed?.samples ?? 0))
        const good = Math.min(
            samples,
            Math.max(0, Math.trunc(observed?.good ?? 0))
        )
        const bad = samples - good
        const burnRate =
            samples > 0
                ? sloRollbackBurnRate({
                      samples,
                      good,
                      target: input.objective.target,
                  })
                : null
        const sufficient = samples >= input.minRequests
        const breached =
            sufficient &&
            burnRate !== null &&
            burnRate >= window.burnRateThreshold
        return {
            windowSeconds: window.windowSeconds,
            burnRateThreshold: window.burnRateThreshold,
            samples,
            good,
            bad,
            burnRate,
            sufficient,
            breached,
        }
    })
    const totalSamples = stats.reduce((sum, stat) => sum + stat.samples, 0)
    if (totalSamples === 0) {
        return {
            decision: 'insufficient_data',
            windows: stats,
            reason: `No real metric samples were found for '${input.objective.metric}' in the configured windows`,
        }
    }
    const sufficient = stats.filter((stat) => stat.sufficient)
    if (sufficient.length === 0) {
        return {
            decision: 'min_requests_not_met',
            windows: stats,
            reason: `The highest sample count is ${String(Math.max(...stats.map((stat) => stat.samples)))}; at least ${String(input.minRequests)} samples are required`,
        }
    }
    const breach = stats.find((stat) => stat.breached)
    if (breach !== undefined) {
        return {
            decision: 'breach',
            windows: stats,
            reason: `Burn rate ${String(breach.burnRate)} over ${String(breach.windowSeconds)}s is at or above ${String(breach.burnRateThreshold)} (${String(breach.bad)} of ${String(breach.samples)} samples bad against target ${String(input.objective.target)})`,
        }
    }
    return { decision: 'no_breach', windows: stats, reason: null }
}

/** True while the policy's last rollback attempt is still inside cooldown. */
export function isSloRollbackCoolingDown(input: {
    readonly lastAttemptAt: Date | null
    readonly now: Date
    readonly cooldownSeconds: number
}): boolean {
    if (input.lastAttemptAt === null) return false
    if (input.cooldownSeconds <= 0) return false
    const elapsedMs = input.now.getTime() - input.lastAttemptAt.getTime()
    return elapsedMs < input.cooldownSeconds * 1000
}

/** Outcome helper for tests and callers that compare statuses. */
export function isRollbackOutcome(outcome: SloRollbackOutcome): boolean {
    return outcome === 'rollback_queued'
}
