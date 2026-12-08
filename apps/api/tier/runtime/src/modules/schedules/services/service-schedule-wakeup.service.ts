import { Context, Duration, Effect, Queue, Schedule } from 'effect'

import type { PostgresEventBusShape } from '@deployer/shared/core/modules/events/bus/postgres-event-bus.service'

/** The signal a schedule mutation (or a finished run) sends to every replica. */
export const SCHEDULE_WAKEUP_SIGNAL = 'schedules'

/**
 * The schedule clock's doorbell.
 *
 * The durable state is the `service_schedules` / `service_schedule_runs` pair: this service only
 * shortens the wait. A hint may be lost (NOTIFY is at-most-once), and the loop recovers at the next
 * due occurrence because it always recomputes from the database. A hint may also arrive twice (the
 * mutation rings locally and its peer notification arrives later); waiting on a capacity-one sliding
 * queue makes a duplicate wake the same as one wake.
 *
 * `publish` never fails: the mutation has already committed, and a failed hint is not a failed
 * schedule write.
 */
export type ServiceScheduleWakeupShape = {
    /** Wake this replica immediately and every peer over LISTEN/NOTIFY. */
    readonly publish: () => Effect.Effect<void>
    /** Wait for the next local hint. Interruptible. */
    readonly await: () => Effect.Effect<void>
    /** Ring only this replica, for a signal that did not travel through Postgres. */
    readonly ring: () => Effect.Effect<void>
}

export class ServiceScheduleWakeup extends Context.Service<
    ServiceScheduleWakeup,
    ServiceScheduleWakeupShape
>()('runtime/ServiceScheduleWakeup') {
    static readonly live = class ServiceScheduleWakeupImpl implements ServiceScheduleWakeupShape {
        /**
         * Constructed eagerly: the queue is the service's own state, and a lazy queue would make
         * `ring` (called from a synchronous notification callback) need an Effect runtime.
         */
        private readonly doorbell = Effect.runSync(Queue.sliding<undefined>(1))

        constructor(private readonly bus: PostgresEventBusShape) {}

        private offer(): void {
            Queue.offerUnsafe(this.doorbell, undefined)
        }

        ring(): ReturnType<ServiceScheduleWakeupShape['ring']> {
            return Effect.sync(() => {
                this.offer()
            })
        }

        await(): ReturnType<ServiceScheduleWakeupShape['await']> {
            return Queue.take(this.doorbell).pipe(Effect.asVoid)
        }

        publish(): ReturnType<ServiceScheduleWakeupShape['publish']> {
            return Effect.suspend(() => {
                // Local first: the replica that made the change must not wait for its own NOTIFY,
                // and a peer-only wake would leave it sleeping until the next occurrence.
                this.offer()
                // The peer notification is fire-and-forget: a schedule write has already
                // committed and must not spend its request latency retrying a hint.
                return Effect.forkDetach(
                    this.bus.notifyWake(SCHEDULE_WAKEUP_SIGNAL).pipe(
                        // A transient NOTIFY failure is retried on a bounded Schedule, then
                        // dropped: the signal is an optimisation, never the source of truth.
                        Effect.retry(
                            Schedule.exponential(Duration.seconds(1)).pipe(
                                Schedule.modifyDelay(({ duration }) =>
                                    Effect.succeed(
                                        Duration.min(
                                            duration,
                                            Duration.seconds(5)
                                        )
                                    )
                                ),
                                Schedule.upTo({ times: 3 })
                            )
                        ),
                        Effect.ignore
                    )
                ).pipe(Effect.asVoid)
            })
        }
    }
}
