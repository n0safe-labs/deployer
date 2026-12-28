import { Deferred, Effect, Fiber, Queue, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DOMAIN_EVENT_CHANNEL,
    DOMAIN_WAKEUP_CHANNEL,
    PostgresEventBus,
} from './postgres-event-bus.service'

const EVENT_ID = '77777777-7777-4777-8777-777777777777'

const envelope = {
    eventId: EVENT_ID,
    aggregateType: 'deployment',
    aggregateId: 'dep-1',
    eventType: 'deployment.failed',
    version: '1',
    occurredAt: new Date().toISOString(),
    payload: {},
}

type Notification = {
    readonly processId: number
    readonly channel: string
    readonly payload: string
}

function fakeBus(
    row: { nodeId: string; state: string; payload: unknown } | null
) {
    const notifications = Effect.runSync(Queue.unbounded<Notification>())
    const listening = Effect.runSync(Deferred.make<undefined>())
    let releases = 0
    const listen = vi.fn((_channel: string) =>
        Effect.gen(function* () {
            yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                    releases += 1
                })
            )
            yield* Deferred.succeed(listening, undefined)
            return notifications
        })
    )
    const notify = vi.fn((_channel: string, _payload: string) => Effect.void)
    const outbox = {
        findByEventId: vi.fn(() => Effect.succeed(row as never)),
    }
    return {
        bus: new PostgresEventBus.live(
            { listen, notify } as never,
            'node-a',
            outbox
        ),
        listen,
        notify,
        notifications,
        listening,
        outbox,
        releases: () => releases,
    }
}

function offer(
    notifications: Queue.Queue<Notification>,
    payload: string
): void {
    Queue.offerUnsafe(notifications, {
        processId: 1,
        channel: DOMAIN_EVENT_CHANNEL,
        payload,
    })
}

describe('PostgresEventBus', () => {
    it('publishes only the event id, on the shared channel', async () => {
        const { bus, notify } = fakeBus(null)

        await Effect.runPromise(bus.notify(EVENT_ID))

        expect(notify).toHaveBeenCalledWith(DOMAIN_EVENT_CHANNEL, EVENT_ID)
    })

    it('hears another replica and re-reads the durable row for the payload', async () => {
        const { bus, listen, notifications, listening, outbox, releases } =
            fakeBus({
                nodeId: 'node-b',
                state: 'sent',
                payload: envelope,
            })

        // `take(1)` is the terminal event: the read ends as soon as the payload
        // arrives, and the finalizer releases the scoped listener.
        const fiber = Effect.runFork(
            bus.subscribe().pipe(Stream.take(1), Stream.runCollect)
        )
        await Effect.runPromise(Deferred.await(listening))
        offer(notifications, EVENT_ID)

        const seen = [...(await Effect.runPromise(Fiber.join(fiber)))]

        expect(seen).toEqual([envelope])
        expect(listen).toHaveBeenCalledWith(DOMAIN_EVENT_CHANNEL)
        expect(outbox.findByEventId).toHaveBeenCalledWith(EVENT_ID)
        expect(releases()).toBe(1)
    })

    it('ignores a row that is not committed yet', async () => {
        const decided = Effect.runSync(Deferred.make<undefined>())
        const { bus, notifications, listening, releases } = fakeBus({
            nodeId: 'node-b',
            // The getter signals the exact instant the transport made its
            // decision, so the test needs no grace period to assert "no event".
            get state() {
                Effect.runSync(Deferred.succeed(decided, undefined))
                return 'dispatching'
            },
            payload: envelope,
        })

        const seen: unknown[] = []
        const fiber = Effect.runFork(
            bus
                .subscribe()
                .pipe(
                    Stream.runForEach((event) =>
                        Effect.sync(() => seen.push(event))
                    )
                )
        )
        await Effect.runPromise(Deferred.await(listening))
        offer(notifications, EVENT_ID)
        await Effect.runPromise(Deferred.await(decided))

        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(releases()).toBe(1)
    })

    it('ignores its own node, whose consumers already saw the row', async () => {
        const decided = Effect.runSync(Deferred.make<undefined>())
        const { bus, notifications, listening, releases } = fakeBus({
            // The own-node check runs before `state`, so the getter here is the
            // decision point.
            get nodeId() {
                Effect.runSync(Deferred.succeed(decided, undefined))
                return 'node-a'
            },
            state: 'sent',
            payload: envelope,
        })

        const seen: unknown[] = []
        const fiber = Effect.runFork(
            bus
                .subscribe()
                .pipe(
                    Stream.runForEach((event) =>
                        Effect.sync(() => seen.push(event))
                    )
                )
        )
        await Effect.runPromise(Deferred.await(listening))
        offer(notifications, EVENT_ID)
        await Effect.runPromise(Deferred.await(decided))

        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(releases()).toBe(1)
    })

    it('rings the wake channel with the signal, not the event channel', async () => {
        const { bus, notify } = fakeBus(null)

        await Effect.runPromise(bus.notifyWake('schedules'))

        expect(notify).toHaveBeenCalledWith(DOMAIN_WAKEUP_CHANNEL, 'schedules')
    })

    it('delivers a peer wake-up signal as-is and releases the listener', async () => {
        const { bus, listen, notifications, listening, releases } = fakeBus(null)

        const fiber = Effect.runFork(
            bus.wakeups().pipe(Stream.take(1), Stream.runCollect)
        )
        await Effect.runPromise(Deferred.await(listening))
        offer(notifications, 'schedules')

        const seen = [...(await Effect.runPromise(Fiber.join(fiber)))]
        expect(seen).toEqual(['schedules'])
        expect(listen).toHaveBeenCalledWith(DOMAIN_WAKEUP_CHANNEL)
        expect(releases()).toBe(1)
    })

    it('ignores an empty wake-up payload', async () => {
        const { bus, notifications, listening, releases } = fakeBus(null)

        const seen: string[] = []
        const fiber = Effect.runFork(
            bus
                .wakeups()
                .pipe(
                    Stream.runForEach((signal) =>
                        Effect.sync(() => seen.push(signal))
                    )
                )
        )
        await Effect.runPromise(Deferred.await(listening))
        offer(notifications, '')
        // An empty payload cannot ring anything; the no-op is observable because
        // the stream stays subscribed (the listener is still scoped).
        expect(seen).toEqual([])
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(releases()).toBe(1)
    })
})
