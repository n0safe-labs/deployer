/**
 * Pure replica and rolling-update decisions for the microservices tier.
 *
 * `bff`, `fleet` and `runtime` hold SSE streams and in-memory event buses, so
 * they only scale past one replica when a shared fan-out transport is
 * configured (`redis` or `postgres`). Stateless apps scale whenever HA is on.
 * Local fan-out keeps stateful apps at one replica.
 */
export type TierSseFanout = 'local' | 'postgres' | 'redis'

export type TierReplicaFlags = {
    readonly ha: boolean
    readonly statelessReplicas: number
    readonly statefulReplicas: number
    readonly sseFanout: TierSseFanout
}

/** Apps whose request handling holds no per-client stream: safe to replicate whenever HA is on. */
export const STATELESS_TIER_APPS: ReadonlySet<string> = new Set([
    'health',
    'identity',
    'project',
])

export function parseTierSseFanout(raw: string | undefined): TierSseFanout {
    const value = raw?.trim().toLowerCase()
    if (value === 'redis') return 'redis'
    if (value === 'postgres') return 'postgres'
    return 'local'
}

export function sharedTierFanoutEnabled(flags: TierReplicaFlags): boolean {
    return flags.sseFanout !== 'local'
}

/** Read the HA flags from an environment record (the process's own, by default). */
export function tierReplicaFlags(
    env: NodeJS.ProcessEnv = process.env
): TierReplicaFlags {
    const count = (raw: string | undefined, fallback: number): number => {
        if (raw === undefined || raw.trim() === '') return fallback
        const parsed = Number(raw)
        return Number.isFinite(parsed) && parsed >= 1
            ? Math.trunc(parsed)
            : fallback
    }
    const flag = (raw: string | undefined): boolean =>
        raw !== undefined &&
        ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())

    return {
        ha: flag(env.DEPLOYER_TIER_HA),
        statelessReplicas: count(env.DEPLOYER_TIER_STATELESS_REPLICAS, 2),
        statefulReplicas: count(env.DEPLOYER_TIER_STATEFUL_REPLICAS, 2),
        sseFanout: parseTierSseFanout(env.DEPLOYER_SSE_FANOUT),
    }
}

/**
 * How many replicas one tier app gets.
 *
 * Stateless apps scale when HA is on. `bff`, `fleet`, `runtime` — and any
 * unknown name, the conservative answer — take `statefulReplicas` only when a
 * shared fan-out (`redis` or `postgres`) is configured; `local` stays at one.
 */
export function planTierReplicas(app: string, flags: TierReplicaFlags): number {
    if (!flags.ha) return 1
    if (STATELESS_TIER_APPS.has(app))
        return Math.max(1, Math.trunc(flags.statelessReplicas))
    if (flags.sseFanout === 'redis' || flags.sseFanout === 'postgres')
        return Math.max(1, Math.trunc(flags.statefulReplicas))
    return 1
}

export type TierRollingUpdateConfig = {
    readonly parallelism: number
    readonly delayMs: number
    readonly order: 'start-first' | 'stop-first'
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

function normalizeReplicas(replicas: number): number {
    if (!Number.isFinite(replicas)) return 1
    return Math.max(1, Math.trunc(replicas))
}

export function boundedTierParallelism(replicas: number): number {
    const normalized = normalizeReplicas(replicas)
    if (normalized <= 1) return 1
    return Math.max(1, Math.min(2, normalized - 1))
}

/**
 * Rolling update plan for the provisioner.
 *
 * The single-replica default keeps the converged `start-first` config that
 * existing tiers already run with `parallelism: 1`, `delayMs: 0` and
 * `failureAction: rollback`. Multiple replicas bound parallelism to
 * `min(2, replicas - 1)`, add a short delay/monitor window and a longer drain
 * grace so a replacement overlaps the old task without taking the service
 * below one serving replica.
 */
export function planTierRollingUpdate(
    replicas: number,
    flags: { readonly sseFanout?: TierSseFanout } = {}
): TierRollingUpdatePlan {
    const normalized = normalizeReplicas(replicas)
    const multi = normalized > 1
    const sharedFanout =
        flags.sseFanout === undefined ? true : flags.sseFanout !== 'local'
    const monitorMs = multi ? 30_000 : 10_000
    return {
        replicas: normalized,
        updateConfig: {
            parallelism: boundedTierParallelism(normalized),
            delayMs: multi ? 5_000 : 0,
            order: 'start-first',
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
            drainMs: multi ? 5_000 : 0,
            zeroDowntime: multi && sharedFanout,
            requiresSharedFanout: multi,
        },
        monitorMs,
    }
}
