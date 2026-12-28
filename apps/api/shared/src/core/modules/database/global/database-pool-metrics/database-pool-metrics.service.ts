import { logger as sharedLogger } from '@n0safe-labs/logger'
import { Cause, Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { PgClient } from '@effect/sql-pg/PgClient'

type PoolMetricsLogger = {
    warn(message: string): void
    debug(message: string): void
}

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
    /** Clients opened on either pool since boot. The Effect PgClient exposes no pool events; always 0. */
    readonly connects: number
    /** Clients retired by either pool since boot. The Effect PgClient exposes no pool events; always 0. */
    readonly removes: number
}

export type DatabasePoolStats = {
    readonly idle: number
    readonly used: number
    readonly acquiring: number
    readonly pending: number
    readonly min: number
    readonly max: number
}

export type DatabasePoolMetricsShape = ServiceLifecycleShape & {
    /**
     * The last sampled counters of both pools. Synchronous on purpose: a log line or
     * a health read must never wait on the database it is measuring.
     */
    readonly snapshot: () => DatabasePoolMetricsSnapshot
    /** Sample once and log; never fails. Exposed so a test (or a one-off diagnostic) can sample on demand. */
    readonly sampleOnce: () => Effect.Effect<void>
}

type PoolStatsSource = Pick<PgClient, 'poolStats'>

type PoolPressureState = 'healthy' | 'waiting' | 'saturated' | 'at-max-idle'

function snapshotOf(stats: DatabasePoolStats): DatabasePoolSnapshot {
    return {
        total: stats.idle + stats.used + stats.acquiring,
        idle: stats.idle,
        waiting: stats.pending,
        max: stats.max,
    }
}

function pressureStateOf(pool: DatabasePoolSnapshot): PoolPressureState {
    if (pool.waiting > 0) {
        return pool.total >= pool.max ? 'saturated' : 'waiting'
    }
    if (pool.total >= pool.max) {
        return pool.idle === 0 ? 'saturated' : 'at-max-idle'
    }
    return 'healthy'
}

/**
 * Samples the request and background Effect PgClients and reports the state that predicts a
 * 500 for the caller: queued clients (`pending > 0`) or a pool at its ceiling with no idle
 * connection left (`idle === 0`).
 *
 * Being AT `max` is not itself saturation: a pool that is full but has idle
 * connections and no waiters is the steady state, and logging it at warn every
 * tick is what made every service look saturated. That case goes to debug on
 * transition only.
 *
 * Healthy/stable pools are silent: no periodic DEBUG summary is emitted, so a
 * steady pool produces zero lines (satisfies DL-069). WARN only fires on a
 * transition into `waiting` or `saturated`; repeated samples in the same state
 * are deduplicated.
 *
 * It never throws and never queries: `poolStats` reads the Effect pool's occupancy, and a
 * failed/missing source keeps the previous sample. `snapshot()` returns the cached sample.
 */
export class DatabasePoolMetricsService extends Context.Service<
    DatabasePoolMetricsService,
    DatabasePoolMetricsShape
>()('shared/DatabasePoolMetricsService') {
    static readonly live = class DatabasePoolMetricsServiceImpl implements DatabasePoolMetricsShape {
        private main: DatabasePoolSnapshot | null = null
        private background: DatabasePoolSnapshot | null = null
        private readonly lastState = new Map<
            'main' | 'background',
            PoolPressureState
        >()
        private readonly logger: PoolMetricsLogger

        constructor(
            private readonly pool: PoolStatsSource | undefined,
            private readonly backgroundPool?: PoolStatsSource,
            private readonly intervalMs: number = SAMPLE_INTERVAL_MS,
            logger?: PoolMetricsLogger
        ) {
            this.logger =
                logger ?? sharedLogger.scope('DatabasePoolMetrics')
        }

        snapshot(): DatabasePoolMetricsSnapshot {
            return {
                main: this.main,
                background: this.background,
                connects: 0,
                removes: 0,
            }
        }

        sampleOnce(): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const [main, background] = yield* Effect.all(
                    [
                        this.readStats('main', this.pool),
                        this.readStats('background', this.backgroundPool),
                    ],
                    { concurrency: 'unbounded' }
                )
                if (main !== undefined) this.main = snapshotOf(main)
                if (background !== undefined)
                    this.background = snapshotOf(background)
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

        private readStats(
            name: 'main' | 'background',
            source: PoolStatsSource | undefined
        ): Effect.Effect<DatabasePoolStats | undefined> {
            if (source === undefined) return Effect.succeed(undefined)
            return Effect.suspend(() => source.poolStats).pipe(
                Effect.catchCause((cause) =>
                    Effect.sync(() => {
                        this.logger.debug(
                            `[db-pool:${name}] stats unavailable — ${Cause.pretty(cause)}`
                        )
                    }).pipe(Effect.as(undefined))
                )
            )
        }

        private report(
            name: 'main' | 'background',
            pool: DatabasePoolSnapshot | null,
            totals: Pick<DatabasePoolMetricsSnapshot, 'connects' | 'removes'>
        ): void {
            if (pool === null) return
            // Per-pool state fingerprint: one line per transition, not per sample.
            const state = pressureStateOf(pool)
            if (this.lastState.get(name) === state) return
            this.lastState.set(name, state)
            if (state === 'healthy') return

            const counters = `total=${String(pool.total)}, idle=${String(
                pool.idle
            )}, waiting=${String(pool.waiting)}, max=${String(
                pool.max
            )}, connects=${String(totals.connects)}, removes=${String(
                totals.removes
            )}`
            if (state === 'at-max-idle') {
                this.logger.debug(
                    `[db-pool:${name}] at max size with idle connections — ${counters}`
                )
                return
            }
            if (state === 'waiting') {
                this.logger.warn(
                    `[db-pool:${name}] ${String(pool.waiting)} client(s) waiting — ${counters}`
                )
                return
            }
            const waiting =
                pool.waiting > 0
                    ? `${String(pool.waiting)} client(s) waiting — `
                    : ''
            this.logger.warn(
                `[db-pool:${name}] saturated — ${waiting}${counters}`
            )
        }
    }
}
