import { Effect, Fiber, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EventEmitter } from 'node:events'

import {
    DOMAIN_EVENT_CHANNEL,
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
    readonly query = vi.fn(() => Promise.resolve({ rows: [] }))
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

        // Wait for LISTEN to be issued before the notification arrives.
        await vi.waitFor(() => {
            expect(client.query).toHaveBeenCalledWith(
                `LISTEN ${DOMAIN_EVENT_CHANNEL}`
            )
        })
        client.emit('notification', { payload: EVENT_ID })

        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(outbox.findByEventId).toHaveBeenCalledWith(EVENT_ID)
        expect(seen[0]).toEqual(envelope)
        await Effect.runPromise(Fiber.interrupt(fiber))
    })

    it('ignores a row that is not committed yet', async () => {
        const { client, bus } = fakePool({
            nodeId: 'node-b',
            state: 'dispatching',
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
        await vi.waitFor(() => {
            expect(client.query).toHaveBeenCalledWith(
                `LISTEN ${DOMAIN_EVENT_CHANNEL}`
            )
        })
        client.emit('notification', { payload: EVENT_ID })

        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
    })

    it('ignores its own node, whose consumers already saw the row', async () => {
        const { client, bus } = fakePool({
            nodeId: 'node-a',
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
        await vi.waitFor(() => {
            expect(client.query).toHaveBeenCalledWith(
                `LISTEN ${DOMAIN_EVENT_CHANNEL}`
            )
        })
        client.emit('notification', { payload: EVENT_ID })

        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(seen).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(fiber))
    })
})
