import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import { STATUS_CHECK_INTERVAL_MS } from '../../status-checks.model'

import { StatusChecksService } from '../status-checks/status-checks.service'

/**
 * The scheduled sweep.
 *
 * ── WHY START IS IDEMPOTENT ────────────────────────────────────────────────
 * The scheduler is built by a Nest factory, and a module rebuilt in a test or a hot
 * reload must not leave a second loop probing the same services twice. `start()` keeps
 * the one stop handle; a second call returns it instead of forking again.
 *
 * ── WHY THE LOOP IS A REGISTRATION, NOT A SERVICE ──────────────────────────
 * The work outlives a request. The host owns the fiber, so application shutdown
 * interrupts and awaits it, exactly like the ingress reconciler and the mesh monitor.
 */

/** The context's ports are not populated while the module is being built; let the app start first. */
const STARTUP_DELAY_MS = 15_000

export type StatusCheckSchedulerRun = () => Effect.Effect<
    void,
    unknown,
    unknown
>

/**
 * The lease name for the singleton sweep.
 *
 * `ControlPlaneLeaderService` already owns the platform's advisory-lock election; a duty
 * with its own name gets its own key on the same mechanism, so the status sweep never
 * competes with the supervisor lease held by another process.
 */
export const STATUS_CHECK_SWEEP_LEASE = 'fleet/status-check-scheduler'

/**
 * The production step: acquire the fleet-wide sweep lease, then run one sweep.
 *
 * Every fleet replica forks this loop, but only the lease holder probes. A follower asks
 * for the lease on its next tick and starts sweeping if the previous leader is gone; the
 * work is never duplicated per replica. Kept separate from the loop so a spec can drive
 * the cadence and the gate without a database.
 */
export function statusCheckSweep(): Effect.Effect<void, unknown, unknown> {
    return Effect.gen(function* () {
        const leader = yield* ControlPlaneLeaderService
        // `tryAcquire` also pings a held session, so a dead leader connection is
        // detected on the next tick instead of being trusted because a local flag says
        // "leader". A follower's failed attempt is a normal skip, not a sweep failure.
        const leading = yield* leader
            .tryAcquire(STATUS_CHECK_SWEEP_LEASE)
            .pipe(Effect.orElseSucceed(() => false))
        if (!leading) return
        const service = yield* StatusChecksService
        yield* service.runOnce()
    })
}

export class StatusCheckScheduler {
    static readonly live = class StatusCheckSchedulerImpl {
        private stop: (() => Promise<void>) | null = null

        constructor(
            private readonly host: EffectHostShape,
            private readonly intervalMs: number = STATUS_CHECK_INTERVAL_MS,
            private readonly initialDelayMs: number = STARTUP_DELAY_MS,
            private readonly run: StatusCheckSchedulerRun = statusCheckSweep
        ) {
            this.start()
        }

        /** Start once; every later call answers the same stop handle. */
        start(): (() => Promise<void>) | undefined {
            if (this.stop !== null) return this.stop
            const logger = new Logger('StatusCheckScheduler')
            this.stop = this.host.fork(
                'fleet/status-check-scheduler',
                Effect.sleep(this.initialDelayMs).pipe(
                    Effect.andThen(
                        Effect.repeat(
                            // Deferred per tick: `run()` builds the sweep that sees
                            // the data as it is now, not as it was at construction.
                            recover(
                                Effect.suspend(() => this.run()),
                                (error) =>
                                    Effect.sync(() => {
                                        logger.warn(
                                            `Status check sweep failed: ${describeFailure(error)}`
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
