import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import { describeFailure, recover } from '@/core/effects'

import { STATUS_CHECK_INTERVAL_MS } from '../status-checks.model'

import { StatusChecksService } from './status-checks.service'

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
 * The production step: resolve the service from the module's Effect context and run one
 * sweep. Kept separate from the loop so a spec can drive the cadence without a database.
 */
export function statusCheckSweep(): Effect.Effect<void, unknown, unknown> {
    return Effect.gen(function* () {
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
