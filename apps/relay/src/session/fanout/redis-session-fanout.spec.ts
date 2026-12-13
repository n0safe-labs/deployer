import { EventEmitter } from 'node:events'

import { Effect, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { RedisSessionFanout, relayFanoutKey } from './redis-session-fanout'

import type { RelayEventEnvelope } from '../store/session.types'
import type Redis from 'ioredis'

/**
 * A deliberately small ioredis double: one shared Redis state, one event
 * emitter per connection. It implements only the commands the fanout uses, so
 * the tests describe the protocol instead of mocking an implementation detail.
 */
class FakeRedis extends EventEmitter {
    readonly subscriptions = new Set<string>()
    disconnected = false

    constructor(readonly state: FakeState = new FakeState()) {
        super()
    }

    duplicate(): FakeRedis {
        const duplicate = new FakeRedis(this.state)
        this.state.duplicates.push(duplicate)
        return duplicate
    }

    rpush(key: string, value: string): Promise<number> {
        const list = this.list(key)
        list.push(value)
        return Promise.resolve(list.length)
    }

    ltrim(key: string, start: number, stop: number): Promise<'OK'> {
        this.state.lists.set(key, slice(this.list(key), start, stop))
        return Promise.resolve('OK' as const)
    }

    pexpire(key: string, milliseconds: number): Promise<number> {
        this.state.expirations.set(key, milliseconds)
        return Promise.resolve(1)
    }

    publish(channel: string, payload: string): Promise<number> {
        this.state.published.push({ channel, payload })
        const subscribers = [...(this.state.subscribers.get(channel) ?? [])]
        for (const subscriber of subscribers) {
            subscriber.emit('message', channel, payload)
        }
        return Promise.resolve(subscribers.length)
    }

    lrange(key: string, start: number, stop: number): Promise<string[]> {
        this.state.onLrange?.(key)
        return Promise.resolve(slice(this.list(key), start, stop))
    }

    subscribe(channel: string): Promise<number> {
        const subscribers =
            this.state.subscribers.get(channel) ?? new Set<FakeRedis>()
        subscribers.add(this)
        this.state.subscribers.set(channel, subscribers)
        this.subscriptions.add(channel)
        this.state.onSubscribe?.(channel)
        return Promise.resolve(1)
    }

    del(key: string): Promise<number> {
        this.state.expirations.delete(key)
        return Promise.resolve(this.state.lists.delete(key) ? 1 : 0)
    }

    disconnect(): void {
        this.disconnected = true
        for (const channel of this.subscriptions) {
            this.state.subscribers.get(channel)?.delete(this)
        }
        this.subscriptions.clear()
    }

    private list(key: string): string[] {
        const existing = this.state.lists.get(key)
        if (existing !== undefined) return existing
        const created: string[] = []
        this.state.lists.set(key, created)
        return created
    }
}

class FakeState {
    readonly lists = new Map<string, string[]>()
    readonly expirations = new Map<string, number>()
    readonly subscribers = new Map<string, Set<FakeRedis>>()
    readonly duplicates: FakeRedis[] = []
    readonly published: { channel: string; payload: string }[] = []
    onLrange: ((key: string) => void) | undefined
    onSubscribe: ((channel: string) => void) | undefined
}

const SECONDS = 1_000
const EXPIRES_AT = Date.now() + 60 * SECONDS

const envelope = (
    sequence: number,
    sessionId = 'session-1',
    expiresAt = EXPIRES_AT
): RelayEventEnvelope => ({
    sessionId,
    kind: 'session.event',
    sequence,
    expiresAt,
    nonce: 'nonce',
    ciphertext: `ciphertext-${String(sequence)}`,
})

const asRedis = (fake: FakeRedis): Redis => fake as unknown as Redis

const sequences = (events: readonly RelayEventEnvelope[]): number[] =>
    events.map((event) => event.sequence)

function slice(
    items: readonly string[],
    start: number,
    stop: number
): string[] {
    const length = items.length
    const from =
        start < 0 ? Math.max(length + start, 0) : Math.min(start, length)
    const to =
        stop < 0 ? Math.max(length + stop, -1) : Math.min(stop, length - 1)
    return items.slice(from, to + 1)
}

function signal(): {
    readonly promise: Promise<string>
    readonly resolve: (value: string) => void
} {
    let resolve: (value: string) => void = () => undefined
    const promise = new Promise<string>((done) => {
        resolve = done
    })
    return { promise, resolve }
}

describe('RedisSessionFanout', () => {
    it('appends to a bounded ring, expires it and publishes the JSON envelope', async () => {
        const fake = new FakeRedis()
        const fanout = new RedisSessionFanout(asRedis(fake), {
            replayLimit: 2,
        })
        const key = relayFanoutKey('session-1')

        for (const sequence of [1, 2, 3]) {
            await Effect.runPromise(
                fanout.publish('session-1', envelope(sequence))
            )
        }

        expect(
            fake.state.lists.get(key)?.map((raw) => JSON.parse(raw))
        ).toEqual([envelope(2), envelope(3)])
        expect(fake.state.expirations.get(key)).toBeGreaterThan(0)
        expect(fake.state.published.map((entry) => entry.channel)).toEqual([
            key,
            key,
            key,
        ])
        expect(
            JSON.parse(fake.state.published[2]?.payload ?? '{}').sequence
        ).toBe(3)
    })

    it('replays entries after afterSequence and then ends the stream', async () => {
        const fake = new FakeRedis()
        const fanout = new RedisSessionFanout(asRedis(fake))
        const key = relayFanoutKey('session-1')

        for (const sequence of [1, 2, 3]) {
            await Effect.runPromise(
                fanout.publish('session-1', envelope(sequence))
            )
        }

        const stream = await Effect.runPromise(fanout.subscribe('session-1', 1))
        const replay = await Effect.runPromise(
            stream.pipe(Stream.take(2), Stream.runCollect)
        )

        expect(sequences(replay)).toEqual([2, 3])
        expect(fake.state.duplicates[0]?.disconnected).toBe(true)
        expect(fake.state.subscribers.get(key)?.size ?? 0).toBe(0)
    })

    it('dedupes replay/live overlap by sequence', async () => {
        const fake = new FakeRedis()
        const fanout = new RedisSessionFanout(asRedis(fake))
        const subscribed = signal()
        const replayed = signal()
        fake.state.onSubscribe = subscribed.resolve
        fake.state.onLrange = replayed.resolve

        const live = await Effect.runPromise(
            Effect.gen(function* () {
                for (const sequence of [1, 2, 3]) {
                    yield* fanout.publish('session-1', envelope(sequence))
                }

                const stream = yield* fanout.subscribe('session-1', 1)
                const fiber = yield* Effect.forkChild(
                    stream.pipe(Stream.take(3), Stream.runCollect)
                )

                yield* Effect.promise(() => subscribed.promise)
                yield* Effect.promise(() => replayed.promise)

                yield* fanout.publish('session-1', envelope(2))
                yield* fanout.publish('session-1', envelope(4))

                return yield* Fiber.join(fiber)
            })
        )

        expect(sequences(live)).toEqual([2, 3, 4])
    })

    it('disconnects a subscriber when the consumer stops', async () => {
        const fake = new FakeRedis()
        const fanout = new RedisSessionFanout(asRedis(fake))
        const subscribed = signal()
        fake.state.onSubscribe = subscribed.resolve

        await Effect.runPromise(
            Effect.gen(function* () {
                yield* fanout.publish('session-1', envelope(1))

                const stream = yield* fanout.subscribe('session-1')
                const fiber = yield* Effect.forkChild(
                    stream.pipe(Stream.take(1), Stream.runCollect)
                )
                yield* Effect.promise(() => subscribed.promise)
                yield* Fiber.join(fiber)
            })
        )

        const subscriber = fake.state.duplicates[0]
        expect(subscriber?.disconnected).toBe(true)
        expect(subscriber?.subscriptions.size).toBe(0)
    })

    it('ends local subscriptions and deletes the ring on close', async () => {
        const fake = new FakeRedis()
        const fanout = new RedisSessionFanout(asRedis(fake))
        const key = relayFanoutKey('session-1')
        const subscribed = signal()
        const replayed = signal()
        fake.state.onSubscribe = subscribed.resolve
        fake.state.onLrange = replayed.resolve

        const result = await Effect.runPromise(
            Effect.gen(function* () {
                yield* fanout.publish('session-1', envelope(1))

                const stream = yield* fanout.subscribe('session-1')
                const fiber = yield* Effect.forkChild(
                    stream.pipe(Stream.runCollect)
                )
                yield* Effect.promise(() => subscribed.promise)
                yield* Effect.promise(() => replayed.promise)

                yield* fanout.close('session-1')

                return yield* Fiber.join(fiber)
            })
        )

        expect([...result]).toEqual([])
        expect(fake.state.lists.has(key)).toBe(false)
        expect(fake.state.duplicates[0]?.disconnected).toBe(true)
    })
})
