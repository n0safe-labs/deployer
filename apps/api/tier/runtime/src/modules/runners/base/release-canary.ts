import type { DeploymentStrategyOptions } from '@deployer/contracts-entities'

/**
 * The canary ramp's pure decisions, shared by the docker and swarm runners.
 *
 * The runner persists ONE weighted window per step into the deployment row's
 * metadata; the platform ingress already reads that window. These helpers only
 * decide the step sequence and judge an observation, so both runners implement
 * the same traffic ramp and the same failure rule.
 */

/** The default canary ramp: a small share first, then each step doubles the evidence. */
export const DEFAULT_CANARY_WEIGHTS = [10, 25, 50, 100] as const

/** The pause used when a strategy names none; the old single-step window used 15s. */
export const DEFAULT_CANARY_PAUSE_SECONDS = 15

/** How long a persisted window may be trusted without the runner refreshing it. */
export const CANARY_WINDOW_GRACE_MS = 30_000

export type CanaryStep = {
    /** The new version's share of traffic. The old version receives the remainder. */
    readonly weight: number
    /** How long the step is observed before advancing, unless promoted. */
    readonly pauseMs: number
}

/**
 * The ordered ramp a strategy runs.
 *
 * A canary uses its explicit `canarySteps` when set, else the standard
 * 10 → 25 → 50 → 100 ramp. A blue-green release has no partial traffic split:
 * it is a single 100 step observed for `drainSeconds`. A rolling/recreate release
 * has no ramp at all.
 */
export function resolveCanarySteps(
    strategy: DeploymentStrategyOptions
): CanaryStep[] {
    if (strategy.mode === 'blue-green') {
        return [
            {
                weight: 100,
                pauseMs: Math.max(0, strategy.drainSeconds ?? 10) * 1000,
            },
        ]
    }
    if (strategy.mode !== 'canary') return []
    const pauseSeconds =
        strategy.canaryPauseSeconds ?? DEFAULT_CANARY_PAUSE_SECONDS
    const declared = strategy.canarySteps ?? []
    const steps: CanaryStep[] = []
    let previous = 0
    for (const step of declared) {
        if (step.weight <= previous) continue
        previous = step.weight
        steps.push({
            weight: step.weight,
            pauseMs: Math.max(0, step.pauseSeconds ?? pauseSeconds) * 1000,
        })
    }
    if (steps.length === 0) {
        for (const weight of DEFAULT_CANARY_WEIGHTS) {
            steps.push({
                weight,
                pauseMs: Math.max(0, pauseSeconds) * 1000,
            })
        }
    } else if (steps[steps.length - 1]?.weight !== 100) {
        steps.push({
            weight: 100,
            pauseMs: Math.max(0, pauseSeconds) * 1000,
        })
    }
    return steps
}

/** What the runner writes into `deployment.metadata.canary` for one step. */
export type CanaryWindow = {
    readonly oldContainerName: string
    readonly newContainerName: string
    readonly oldWeight: number
    readonly newWeight: number
    readonly step: number
    readonly totalSteps: number
    readonly requestedWeight: number
    readonly state: 'ramping'
    readonly startedAt: string
    readonly updatedAt: string
    readonly until: string
}

export function canaryWindowForStep(input: {
    readonly oldContainerName: string
    readonly newContainerName: string
    readonly stepIndex: number
    readonly steps: readonly CanaryStep[]
    readonly startedAt: string
    readonly now?: Date
}): CanaryWindow {
    const step = input.steps[input.stepIndex] ?? {
        weight: 100,
        pauseMs: 0,
    }
    const now = input.now ?? new Date()
    const weight = Math.min(100, Math.max(0, step.weight))
    return {
        oldContainerName: input.oldContainerName,
        newContainerName: input.newContainerName,
        oldWeight: 100 - weight,
        newWeight: weight,
        step: input.stepIndex,
        totalSteps: input.steps.length,
        requestedWeight: step.weight,
        state: 'ramping',
        startedAt: input.startedAt,
        updatedAt: now.toISOString(),
        // A window whose runner died must expire: the route source trusts `until`
        // rather than a status a crashed process never wrote.
        until: new Date(
            now.getTime() + step.pauseMs + CANARY_WINDOW_GRACE_MS
        ).toISOString(),
    }
}

export type CanaryControlAction = 'promote' | 'abort'

/** How long to wait before the next control/health poll, never longer than one second. */
export function nextCanaryControlPollMs(
    pauseMs: number,
    elapsedMs: number
): number {
    if (pauseMs <= 0) return 0
    return Math.max(0, Math.min(1000, pauseMs - elapsedMs))
}

/**
 * The command a person left on the deployment row, if any. Unknown shapes are
 * ignored: a hand-edited row must never abort a release.
 */
export function canaryControlAction(
    metadata: Record<string, unknown> | null | undefined
): CanaryControlAction | null {
    const control = metadata?.canaryControl
    if (typeof control !== 'object' || control === null) return null
    const action = (control as Record<string, unknown>).action
    return action === 'promote' || action === 'abort' ? action : null
}

/** One health/metric sample of the new version. */
export type CanaryObservation = {
    readonly healthy: boolean
    readonly status: string
    readonly restartCount: number
    readonly memoryUsageBytes?: number
    readonly memoryLimitBytes?: number
}

/**
 * Why this sample fails the metric gate, or null when it passes.
 *
 * Health is the hard gate. A restart during the window is a failed release even
 * when the container is healthy again by the time of the poll — that is exactly
 * the crash loop a canary exists to catch. Memory is compared to the container's
 * own limit, so an unbounded container is not failed for a number nobody set.
 */
export function canaryObservationProblem(
    observation: CanaryObservation,
    baseline: CanaryObservation
): string | null {
    if (!observation.healthy) {
        return `The new version reported '${observation.status}' during the canary window`
    }
    if (observation.restartCount > baseline.restartCount) {
        return `The new version restarted ${String(
            observation.restartCount - baseline.restartCount
        )} time(s) during the canary window`
    }
    const limit = observation.memoryLimitBytes ?? 0
    const usage = observation.memoryUsageBytes ?? 0
    if (limit > 0 && usage > limit * 0.98) {
        return `The new version used ${String(usage)} of its ${String(limit)} byte memory limit during the canary window`
    }
    return null
}
