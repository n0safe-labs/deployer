import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import { DRIFT_MAX_SCHEDULER_MS } from './drift-reconciliation.rules'
import { DriftReconciliationBoundsError } from './drift-reconciliation.errors'
import { DriftReconcileService } from './drift-reconcile.service'

/** How often the leader scans every organization/environment scope with desired state. */
export const DRIFT_RECONCILE_INTERVAL_MS = 60_000

/** Let the Nest context and Effect runtime boot before the first tick. */
const STARTUP_DELAY_MS = 15_000

/** Advisory lease name for the singleton sweep. */
export const DRIFT_RECONCILE_SWEEP_LEASE = 'fleet/drift-reconcile-scheduler'

export type DriftReconcileSchedulerRun = () => Effect.Effect<
    void,
    unknown,
    unknown
>

/**
 * Production tick: acquire the fleet-wide advisory lease, then run one
 * scheduled sweep over the scopes enumerated from persisted successful
 * deployments. A follower skips; a dead leader's lease is refreshed on the next
 * tick. None of the sweep rows are written under a default organization — the
 * service iterates the data-derived organization/environment scopes.
 */
export function driftReconcileSweep(): Effect.Effect<void, unknown, unknown> {
    return Effect.gen(function* () {
        const leader = yield* ControlPlaneLeaderService
        const leading = yield* leader
            .tryAcquire(DRIFT_RECONCILE_SWEEP_LEASE)
            .pipe(Effect.orElseSucceed(() => false))
        if (!leading) return
        const service = yield* DriftReconcileService
        yield* service.runScheduledSweep().pipe(Effect.asVoid)
    })
}

function assertSchedulerMs(
    field: 'intervalMs' | 'initialDelayMs',
    value: number,
    min: number
): number {
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        !Number.isInteger(value) ||
        value < min ||
        value > DRIFT_MAX_SCHEDULER_MS
    ) {
        throw new DriftReconciliationBoundsError({
            code:
                field === 'intervalMs'
                    ? 'drift_scheduler_interval_out_of_bounds'
                    : 'drift_scheduler_initial_delay_out_of_bounds',
            field,
            reason:
                field === 'intervalMs'
                    ? `Drift reconcile interval must be a finite integer between 1 and ${String(DRIFT_MAX_SCHEDULER_MS)} ms.`
                    : `Drift reconcile startup delay must be a finite integer between 0 and ${String(DRIFT_MAX_SCHEDULER_MS)} ms.`,
        })
    }
    return value
}

export class DriftReconcileScheduler {
    static readonly live = class DriftReconcileSchedulerImpl {
        private stop: (() => Promise<void>) | null = null

        constructor(
            private readonly host: EffectHostShape,
            private readonly intervalMs: number = DRIFT_RECONCILE_INTERVAL_MS,
            private readonly initialDelayMs: number = STARTUP_DELAY_MS,
            private readonly run: DriftReconcileSchedulerRun = driftReconcileSweep
        ) {
            assertSchedulerMs('intervalMs', intervalMs, 1)
            assertSchedulerMs('initialDelayMs', initialDelayMs, 0)
            this.start()
        }

        /** Start once; every later call answers the same stop handle. */
        start(): (() => Promise<void>) | undefined {
            if (this.stop !== null) return this.stop
            const logger = new Logger('DriftReconcileScheduler')
            this.stop = this.host.fork(
                'fleet/drift-reconcile-scheduler',
                Effect.sleep(this.initialDelayMs).pipe(
                    Effect.andThen(
                        Effect.repeat(
                            recover(
                                Effect.suspend(() => this.run()),
                                (error) =>
                                    Effect.sync(() => {
                                        logger.warn(
                                            `Drift reconcile sweep failed: ${describeFailure(error)}`
                                        )
                                    })
                            ),
                            Schedule.spaced(this.intervalMs)
                        )
                    )
                )
            )
            return this.stop
        }

        async onApplicationShutdown(): Promise<void> {
            const stop = this.stop
            this.stop = null
            if (stop !== null) await stop()
        }
    }
}
