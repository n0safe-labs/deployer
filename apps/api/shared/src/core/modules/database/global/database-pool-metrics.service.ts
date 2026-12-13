import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import type { Pool } from 'pg'

/** How often the pools are sampled. Inside the 10–15 s band the fleet budgets for. */
const SAMPLE_INTERVAL_MS = 12_500

export type DatabasePoolSnapshot = {
    readonly total: number
    readonly idle: number
    readonly waiting: number
    readonly max: number
}

export type DatabasePoolMetricsSnapshot = {
    readonly main: DatabasePoolSnapshot | null
    readonly background: DatabasePoolSnapshot | null
    /** Clients opened on either pool since boot (`connect` events). */
    readonly connects: number
    /** Clients retired by either pool since boot (`remove` events). */
    readonly removes: number
}

export type DatabasePoolMetricsShape = ServiceLifecycleShape & {
    /**
     * The current counters of both pools. Synchronous on purpose: a log line or
     * a health read must never wait on the database it is measuring.
     */
    readonly snapshot: () => DatabasePoolMetricsSnapshot
    /** Sample once and log; never fails. Exposed so a test (or a one-off diagnostic) can sample on demand. */
    readonly sampleOnce: () => Effect.Effect<void>
}

type PoolCounter = Pick<
    Pool,
    'totalCount' | 'idleCount' | 'waitingCount' | 'options'
>

function readNumber(read: () => number | undefined): number {
    try {
        const value = read()
        return value !== undefined && Number.isFinite(value) ? value : 0
    } catch {
        // A pool that is already tearing down may throw on a counter accessor;
        // a metric is not worth failing the process for.
        return 0
    }
}

function snapshotOf(
    pool: PoolCounter | undefined
): DatabasePoolSnapshot | null {
    if (pool === undefined) return null
    return {
        total: readNumber(() => pool.totalCount),
        idle: readNumber(() => pool.idleCount),
        waiting: readNumber(() => pool.waitingCount),
        max: readNumber(() => pool.options.max),
    }
}

/**
 * Samples the request and background pools and reports the state that predicts a
 * 500 for the caller: queued clients (`waitingCount > 0`) or a pool at its
 * ceiling with no idle connection left (`idleCount === 0`).
 *
 * Being AT `max` is not itself saturation: a pool that is full but has idle
 * connections and no waiters is the steady state, and logging it at warn every
 * tick is what made every service look saturated. That case goes to debug.
 *
 * It never throws and never queries: reading `pg.Pool`'s counters is
 * synchronous, so the observer cannot become the outage it is meant to detect.
 * `connect`/`remove` are counted so a leak (growing `connects`, flat `removes`)
 * is visible without a database probe.
 */
export class DatabasePoolMetricsService extends Context.Service<
    DatabasePoolMetricsService,
    DatabasePoolMetricsShape
>()('shared/DatabasePoolMetricsService') {
    static readonly live = class DatabasePoolMetricsServiceImpl implements DatabasePoolMetricsShape {
        private connects = 0
        private removes = 0
        private readonly logger: Pick<Logger, 'warn' | 'debug'>

        constructor(
            private readonly pool: Pool | undefined,
            private readonly backgroundPool?: Pool,
            private readonly intervalMs: number = SAMPLE_INTERVAL_MS,
            logger?: Pick<Logger, 'warn' | 'debug'>
        ) {
            this.logger = logger ?? new Logger('DatabasePoolMetrics')
            this.pool?.on('connect', () => {
                this.connects += 1
            })
            this.pool?.on('remove', () => {
                this.removes += 1
            })
            this.backgroundPool?.on('connect', () => {
                this.connects += 1
            })
            this.backgroundPool?.on('remove', () => {
                this.removes += 1
            })
        }

        snapshot(): DatabasePoolMetricsSnapshot {
            return {
                main: snapshotOf(this.pool),
                background: snapshotOf(this.backgroundPool),
                connects: this.connects,
                removes: this.removes,
            }
        }

        sampleOnce(): Effect.Effect<void> {
            return Effect.sync(() => {
                const snapshot = this.snapshot()
                this.report('main', snapshot.main, snapshot)
                this.report('background', snapshot.background, snapshot)
            }).pipe(
                Effect.catchCause(
                    () =>
                        // Metrics are observability; they must never take down the
                        // process or fail a lifecycle tick.
                        Effect.void
                )
            )
        }

        run(): Effect.Effect<void> {
            return Effect.forever(
                Effect.sleep(this.intervalMs).pipe(
                    Effect.andThen(this.sampleOnce())
                )
            )
        }

        private report(
            name: 'main' | 'background',
            pool: DatabasePoolSnapshot | null,
            totals: Pick<DatabasePoolMetricsSnapshot, 'connects' | 'removes'>
        ): void {
            if (pool === null) return
            const counters = `total=${String(pool.total)}, idle=${String(
                pool.idle
            )}, waiting=${String(pool.waiting)}, max=${String(
                pool.max
            )}, connects=${String(totals.connects)}, removes=${String(
                totals.removes
            )}`
            if (pool.waiting > 0) {
                this.logger.warn(
                    `[db-pool:${name}] ${String(pool.waiting)} client(s) waiting — ${counters}`
                )
            }
            if (pool.total >= pool.max) {
                if (pool.waiting > 0 || pool.idle === 0) {
                    this.logger.warn(
                        `[db-pool:${name}] saturated — ${counters}`
                    )
                } else {
                    this.logger.debug(
                        `[db-pool:${name}] at max size with idle connections — ${counters}`
                    )
                }
            }
        }
    }
}
