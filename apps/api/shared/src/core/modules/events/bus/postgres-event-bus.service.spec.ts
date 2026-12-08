import { EventEmitter } from 'node:events'

import { Deferred, Effect, Fiber, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DOMAIN_EVENT_CHANNEL,
    DOMAIN_WAKEUP_CHANNEL,
    PostgresEventBus,
} from './postgres-event-bus.service'

import type { Pool } from 'pg'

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

/** A `pg` client that behaves like an EventEmitter, as the driver's connection does. */
class FakeClient extends EventEmitter {
    readonly listening = Effect.runSync(Deferred.make<undefined>())
    readonly query = vi.fn((statement: unknown) => {
        if (typeof statement === 'string' && statement.startsWith('LISTEN')) {
            Effect.runSync(Deferred.succeed(this.listening, undefined))
        }
        return Promise.resolve({ rows: [] })
    })
    readonly release = vi.fn()
}

function fakePool(
    row: { nodeId: string; state: string; payload: unknown } | null
) {
    const client = new FakeClient()
    const pool = {
        query: vi.fn(() => Promise.resolve({ rows: [] })),
        connect: vi.fn(() => Promise.resolve(client)),
    }
    const outbox = {
        findByEventId: vi.fn(() => Effect.succeed(row as never)),
    }
    return {
        client,
        pool,
        outbox,
        bus: new PostgresEventBus.live(
            pool as unknown as Pool,
            'node-a',
            outbox
        ),
    }
}

describe('PostgresEventBus', () => {
    it('publishes only the event id, on the shared channel', async () => {
        const { pool, bus } = fakePool(null)

        await Effect.runPromise(bus.notify(EVENT_ID))

        expect(pool.query).toHaveBeenCalledWith('SELECT pg_notify($1, $2)', [
            DOMAIN_EVENT_CHANNEL,
            EVENT_ID,
        ])
    })

    it('hears another replica and re-reads the durable row for the payload', async () => {
        const { client, bus, outbox } = fakePool({
            nodeId: 'node-b',
            state: 'sent',
            payload: envelope,
        })

        // `take(1)` is the terminal event: the read ends as soon as the payload
        // arrives, and the finalizer releases the dedicated connection.
        const fiber = Effect.runFork(
            bus.subscribe().pipe(Stream.take(1), Stream.runCollect)
        )
        await Effect.runPromise(Deferred.await(client.listening))
        client.emit('notification', { payload: EVENT_ID })

        const seen = [...(await Effect.runPromise(Fiber.join(fiber)))]

        expect(seen).toEqual([envelope])
        expect(outbox.findByEventId).toHaveBeenCalledWith(EVENT_ID)
        expect(client.release).toHaveBeenCalledTimes(1)
        expect(client.listenerCount('notification')).toBe(0)
    })

    it('ignores a row that is not committed yet', async () => {
        const decided = Effect.runSync(Deferred.make<undefined>())
        const { client, bus } = fakePool({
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
        await Effect.runPromise(Deferred.await(client.listening))
        client.emit('notification', { payload: EVENT_ID })
        await Effect.runPromise(Deferred.await(decided))

        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(client.release).toHaveBeenCalledTimes(1)
        expect(client.listenerCount('notification')).toBe(0)
    })

    it('ignores its own node, whose consumers already saw the row', async () => {
        const decided = Effect.runSync(Deferred.make<undefined>())
        const { client, bus } = fakePool({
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
        await Effect.runPromise(Deferred.await(client.listening))
        client.emit('notification', { payload: EVENT_ID })
        await Effect.runPromise(Deferred.await(decided))

        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(client.release).toHaveBeenCalledTimes(1)
        expect(client.listenerCount('notification')).toBe(0)
    })

    it('rings the wake channel with the signal, not the event channel', async () => {
        const { pool, bus } = fakePool(null)

        await Effect.runPromise(bus.notifyWake('schedules'))

        expect(pool.query).toHaveBeenCalledWith('SELECT pg_notify($1, $2)', [
            DOMAIN_WAKEUP_CHANNEL,
            'schedules',
        ])
    })

    it('delivers a peer wake-up signal as-is and releases the listener', async () => {
        const { client, bus } = fakePool(null)

        const fiber = Effect.runFork(
            bus.wakeups().pipe(Stream.take(1), Stream.runCollect)
        )
        await Effect.runPromise(Deferred.await(client.listening))
        client.emit('notification', { payload: 'schedules' })

        const seen = [...(await Effect.runPromise(Fiber.join(fiber)))]
        expect(seen).toEqual(['schedules'])
        expect(client.release).toHaveBeenCalledTimes(1)
        expect(client.listenerCount('notification')).toBe(0)
    })

    it('ignores an empty wake-up payload', async () => {
        const { client, bus } = fakePool(null)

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
        await Effect.runPromise(Deferred.await(client.listening))
        client.emit('notification', { payload: '' })
        // An empty payload cannot ring anything; the no-op is observable because
        // the stream stays subscribed (the client is still listening).
        expect(seen).toEqual([])
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(client.release).toHaveBeenCalledTimes(1)
    })
})
