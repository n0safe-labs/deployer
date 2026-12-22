/**
 * Pure rolling-update planning for tier services.
 *
 * A single replica cannot use `start-first`: there is no second task to absorb
 * traffic while the old one stops, so the replacement is `stop-first`. With two
 * or more replicas, start the replacement first and keep at least one old task
 * serving: parallelism is bounded to 2 and never exceeds `replicas - 1`.
 * Rollback on failure is always requested so a bad image restores the previous
 * task.
 */
export type TierRollingOrder = 'start-first' | 'stop-first'

export type TierRollingUpdateConfig = {
    readonly parallelism: number
    readonly delayMs: number
    readonly order: TierRollingOrder
    readonly failureAction: 'rollback'
}

export type TierRollingHealthPlan = {
    readonly monitorMs: number
    readonly intervalMs: number
    readonly timeoutMs: number
    readonly retries: number
    readonly startPeriodMs: number
}

export type TierRollingDrainPlan = {
    readonly stopGracePeriodSeconds: number
    readonly drainMs: number
    readonly zeroDowntime: boolean
    readonly requiresSharedFanout: boolean
}

export type TierRollingUpdatePlan = {
    readonly replicas: number
    readonly updateConfig: TierRollingUpdateConfig
    readonly health: TierRollingHealthPlan
    readonly drain: TierRollingDrainPlan
    readonly monitorMs: number
}

export type PlanTierRollingUpdateFlags = {
    readonly sharedFanout?: boolean
    readonly delayMs?: number
    readonly monitorMs?: number
    readonly drainMs?: number
}

function normalizeReplicas(replicas: number): number {
    if (!Number.isFinite(replicas)) return 1
    return Math.max(1, Math.trunc(replicas))
}

export function boundedRollingParallelism(replicas: number): number {
    const normalized = normalizeReplicas(replicas)
    if (normalized <= 1) return 1
    return Math.max(1, Math.min(2, normalized - 1))
}

export function rollingUpdateOrder(replicas: number): TierRollingOrder {
    return normalizeReplicas(replicas) > 1 ? 'start-first' : 'stop-first'
}

export function isZeroDowntimeRolling(replicas: number): boolean {
    return normalizeReplicas(replicas) > 1
}

export function planTierRollingUpdate(
    replicas: number,
    flags: PlanTierRollingUpdateFlags = {}
): TierRollingUpdatePlan {
    const normalized = normalizeReplicas(replicas)
    const multi = normalized > 1
    const monitorMs = flags.monitorMs ?? (multi ? 30_000 : 10_000)
    const delayMs = flags.delayMs ?? (multi ? 5_000 : 0)
    const drainMs = flags.drainMs ?? (multi ? 5_000 : 0)
    const sharedFanout = flags.sharedFanout ?? true
    return {
        replicas: normalized,
        updateConfig: {
            parallelism: boundedRollingParallelism(normalized),
            delayMs,
            order: rollingUpdateOrder(normalized),
            failureAction: 'rollback',
        },
        health: {
            monitorMs,
            intervalMs: 10_000,
            timeoutMs: 5_000,
            retries: 3,
            startPeriodMs: 30_000,
        },
        drain: {
            stopGracePeriodSeconds: multi ? 30 : 10,
            drainMs,
            zeroDowntime: multi && sharedFanout,
            requiresSharedFanout: multi,
        },
        monitorMs,
    }
}
