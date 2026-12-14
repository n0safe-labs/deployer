import { Context, Effect, Layer, Ref, Semaphore } from 'effect'

import type { SystemMetricsSnapshot } from '@deployer/contracts-entities'

import { systeminformationProbe, type MachineProbe } from '../probe'
import { toSnapshot } from '../snapshot'

import type { MetricsUnavailable } from '../errors'

/** How long a snapshot is reused. */
export const DEFAULT_SNAPSHOT_TTL_MS = 15_000

export type SystemMetricsShape = {
    /**
     * The machine's current snapshot. A recent one is reused; `force` takes a fresh one. Callers that
     * arrive while a snapshot is being taken wait for that one instead of starting another, and a
     * failed sampling is never cached.
     */
    readonly snapshot: (options?: {
        readonly force?: boolean
    }) => Effect.Effect<SystemMetricsSnapshot, MetricsUnavailable>
}

export type SystemMetricsOptions = {
    readonly probe?: MachineProbe
    readonly ttlMs?: number
    /** The clock, in epoch milliseconds. */
    readonly now?: () => number
    /** This process's id, to pick it out of the process list. */
    readonly pid?: number
}

class SystemMetricsImpl implements SystemMetricsShape {
    private readonly probe: MachineProbe
    private readonly ttlMs: number
    private readonly now: () => number
    private readonly pid: number
    private readonly cache: Ref.Ref<CachedSnapshot | null>
    /** One sampling at a time: a caller that waits here finds the snapshot the first one took. */
    private readonly oneAtATime = Semaphore.makeUnsafe(1)

    constructor(options: SystemMetricsOptions = {}) {
        this.probe = options.probe ?? systeminformationProbe
        this.ttlMs = options.ttlMs ?? DEFAULT_SNAPSHOT_TTL_MS
        this.now = options.now ?? Date.now
        this.pid = options.pid ?? process.pid
        this.cache = Ref.makeUnsafe<CachedSnapshot | null>(null)
    }

    private fresh(
        force: boolean,
        arrivedAtMs: number
    ): Effect.Effect<SystemMetricsSnapshot, MetricsUnavailable> {
        return Effect.gen({ self: this }, function* () {
            const cached = yield* Ref.get(this.cache)
            // A sampling that finished since this caller arrived is the one it was waiting for, forced or not.
            if (
                cached !== null &&
                (cached.completedAtMs >= arrivedAtMs ||
                    (!force && this.now() - cached.capturedAtMs < this.ttlMs))
            ) {
                return cached.snapshot
            }
            const startedAtMs = this.now()
            const readings = yield* this.probe
            const snapshot = toSnapshot(readings, this.pid, new Date())
            yield* Ref.set(this.cache, {
                capturedAtMs: startedAtMs,
                completedAtMs: this.now(),
                snapshot,
            })
            return snapshot
        })
    }

    snapshot(opts?: {
        readonly force?: boolean
    }): Effect.Effect<SystemMetricsSnapshot, MetricsUnavailable> {
        const force = opts?.force ?? false
        const arrivedAtMs = this.now()
        return Effect.gen({ self: this }, function* () {
            // A fresh cache is answered at once, without queueing behind a sampling.
            const cached = yield* Ref.get(this.cache)
            if (
                !force &&
                cached !== null &&
                this.now() - cached.capturedAtMs < this.ttlMs
            )
                return cached.snapshot
            return yield* this.oneAtATime.withPermits(1)(
                this.fresh(force, arrivedAtMs)
            )
        })
    }
}

export class SystemMetrics extends Context.Service<
    SystemMetrics,
    SystemMetricsShape
>()('system-metrics/SystemMetrics') {
    static readonly live = SystemMetricsImpl

    static readonly layer = (options?: SystemMetricsOptions) =>
        Layer.sync(SystemMetrics, () => new SystemMetrics.live(options))
}

type CachedSnapshot = {
    /** When the sampling started: what the TTL counts from. */
    readonly capturedAtMs: number
    /** When it finished: a caller that arrived before this shares it. */
    readonly completedAtMs: number
    readonly snapshot: SystemMetricsSnapshot
}
