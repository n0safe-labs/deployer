import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    SERVICE_HEALTH_STARTUP_DELAY_MS,
    SERVICE_HEALTH_SWEEP_INTERVAL_MS,
    SERVICE_HEALTH_SWEEP_LEASE,
} from '../../service-health.model'

import { ServiceHealthService } from '../service-health/service-health.service'

export { SERVICE_HEALTH_SWEEP_LEASE }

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
 * interrupts and awaits it, exactly like the ingress reconciler and the status checker.
 */

export type ServiceHealthSchedulerRun = () => Effect.Effect<
    void,
    unknown,
    unknown
>

/**
 * The production step: acquire the fleet-wide sweep lease, then run one sweep.
 *
 * Every fleet replica forks this loop, but only the lease holder probes. A follower asks
 * for the lease on its next tick and starts sweeping if the previous leader is gone; the
 * work is never duplicated per replica. The in-process single-flight gate in
 * `ServiceHealthService` covers a slow sweep delaying the next tick.
 */
export function serviceHealthSweep(): Effect.Effect<void, unknown, unknown> {
    return Effect.gen(function* () {
        const leader = yield* ControlPlaneLeaderService
        // `tryAcquire` also pings a held session, so a dead leader connection is
        // detected on the next tick instead of being trusted because a local flag says
        // "leader". A follower's failed attempt is a normal skip, not a sweep failure.
        const leading = yield* leader
            .tryAcquire(SERVICE_HEALTH_SWEEP_LEASE)
            .pipe(Effect.orElseSucceed(() => false))
        if (!leading) return
        const service = yield* ServiceHealthService
        yield* service.runOnce()
    })
}

export class ServiceHealthScheduler {
    static readonly live = class ServiceHealthSchedulerImpl {
        private stop: (() => Promise<void>) | null = null

        constructor(
            private readonly host: EffectHostShape,
            private readonly intervalMs: number = SERVICE_HEALTH_SWEEP_INTERVAL_MS,
            private readonly initialDelayMs: number = SERVICE_HEALTH_STARTUP_DELAY_MS,
            private readonly run: ServiceHealthSchedulerRun = serviceHealthSweep
        ) {
            this.start()
        }

        /** Start once; every later call answers the same stop handle. */
        start(): (() => Promise<void>) | undefined {
            if (this.stop !== null) return this.stop
            const logger = new Logger('ServiceHealthScheduler')
            this.stop = this.host.fork(
                'fleet/service-health-scheduler',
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
                                            `Service health sweep failed: ${describeFailure(error)}`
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
