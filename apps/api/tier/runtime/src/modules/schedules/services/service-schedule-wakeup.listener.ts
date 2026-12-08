import { Duration, Effect, Schedule, Stream } from 'effect'

import {
    AppLifecyclePhase,
    type AppLifecycleShape,
} from '@n0safe-labs/lifecycle'

import type { EffectHostShape } from '@deployer/nest-effect'
import type { PostgresEventBusShape } from '@deployer/shared/core/modules/events/bus/postgres-event-bus.service'

import {
    SCHEDULE_WAKEUP_SIGNAL,
    type ServiceScheduleWakeupShape,
} from './service-schedule-wakeup.service'

export const SCHEDULE_WAKEUP_LISTENER = Symbol(
    'runtime:schedule-wakeup-listener'
)

/** Reconnect the LISTEN connection on a bounded backoff; a lost hint is recovered at the next due time. */
const RECONNECT = Schedule.exponential(Duration.seconds(1)).pipe(
    Schedule.modifyDelay(({ duration }) =>
        Effect.succeed(Duration.min(duration, Duration.seconds(10)))
    )
)

/**
 * Turns the two external edges into local doorbell rings:
 *
 * - a peer replica's `pg_notify` for a schedule mutation or a finished run, and
 * - the application lifecycle reaching a phase where the global database pool is real.
 *
 * The second one replaces the old startup delay: a schedule created before the node finished setup
 * is not woken by a 30-second tick, it is woken the moment the app becomes ready. Both edges only
 * ring; they never carry the schedule state, so a missed ring cannot lose a run.
 */
export function startScheduleWakeupListener(
    host: EffectHostShape,
    bus: PostgresEventBusShape,
    wakeup: ServiceScheduleWakeupShape,
    lifecycle: AppLifecycleShape
) {
    const peerSignals = bus.wakeups().pipe(
        Stream.filter((signal) => signal === SCHEDULE_WAKEUP_SIGNAL),
        Stream.tap(() => wakeup.ring()),
        // The LISTEN client was released when the stream failed; `retry` opens a fresh one.
        Stream.retry(RECONNECT),
        Stream.runDrain,
        Effect.catchCause((cause) =>
            Effect.logWarning(
                `Schedule wake-up listener stopped: ${String(cause)}`
            )
        ),
        Effect.forever
    )

    const lifecycleSignals = lifecycle.events.pipe(
        Stream.filter(
            (event) =>
                event.phase === AppLifecyclePhase.READY ||
                event.phase === AppLifecyclePhase.DEGRADED
        ),
        Stream.tap(() => wakeup.ring()),
        Stream.runDrain,
        Effect.catchCause((cause) =>
            Effect.logWarning(
                `Schedule lifecycle listener stopped: ${String(cause)}`
            )
        ),
        Effect.forever
    )

    const stop = host.fork(
        'runtime/schedule-wakeup-listener',
        Effect.all([peerSignals, lifecycleSignals], { concurrency: 2 }).pipe(
            Effect.asVoid
        )
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
