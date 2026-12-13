import { Effect, Queue, Stream } from 'effect'

import type { SessionFanoutShape } from './session-fanout'
import type { RelayEventEnvelope } from '../store/session.types'
import type Redis from 'ioredis'

/**
 * One bounded event ring and one pub/sub channel per session. The list is the
 * replay window; the channel is the cross-replica delivery path. Both use the
 * same name because Redis keys and channels are separate namespaces, and the
 * architecture doc's schema names the event list and channel identically.
 */
const PREFIX = 'deployer:relay:session:'

export const relayFanoutKey = (sessionId: string): string =>
    `${PREFIX}${sessionId}:events`

export const relayFanoutChannel = (sessionId: string): string =>
    relayFanoutKey(sessionId)

const DEFAULT_REPLAY_LIMIT = 128
const DEFAULT_MAX_TTL_MS = 2 * 60 * 60 * 1_000
const TTL_GRACE_MS = 60 * 1_000
const MIN_TTL_MS = 1_000

export type RedisSessionFanoutOptions = {
    /** Newest envelopes kept for replay. The in-memory fanout uses 128. */
    readonly replayLimit?: number
    /** Hard cap for the list TTL, independent of a caller-supplied `expiresAt`. */
    readonly maxTtlMs?: number
}

/**
 * Redis-backed session fanout.
 *
 * `publish` appends the sealed envelope to a bounded per-session list, trims it
 * to the replay window and publishes the same JSON on the session channel.
 * `subscribe` attaches a dedicated subscriber before reading the replay list, so
 * an envelope published between the read and the live subscription is still
 * delivered; the stream dedupes by sequence to absorb that overlap.
 *
 * The subscriber connection is owned by the stream and disconnected when the
 * stream ends, fails or is interrupted.
 */
export class RedisSessionFanout implements SessionFanoutShape {
    private readonly stops = new Map<string, Set<() => void>>()
    private readonly replayLimit: number
    private readonly maxTtlMs: number

    constructor(
        private readonly redis: Redis,
        options: RedisSessionFanoutOptions = {}
    ) {
        this.replayLimit = Math.max(
            1,
            Math.floor(options.replayLimit ?? DEFAULT_REPLAY_LIMIT)
        )
        this.maxTtlMs = Math.max(
            MIN_TTL_MS,
            options.maxTtlMs ?? DEFAULT_MAX_TTL_MS
        )
    }

    publish(
        sessionId: string,
        envelope: RelayEventEnvelope
    ): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const key = relayFanoutKey(sessionId)
            const channel = relayFanoutChannel(sessionId)
            const payload = JSON.stringify(envelope)
            yield* Effect.tryPromise({
                try: async () => {
                    await this.redis.rpush(key, payload)
                    await this.redis.ltrim(key, -this.replayLimit, -1)
                    await this.redis.pexpire(key, this.ttlMs(envelope))
                    await this.redis.publish(channel, payload)
                },
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.void))
        })
    }

    subscribe(
        sessionId: string,
        afterSequence?: number
    ): Effect.Effect<Stream.Stream<RelayEventEnvelope>> {
        return Effect.succeed(
            Stream.callback<RelayEventEnvelope>((queue) =>
                Effect.gen({ self: this }, function* () {
                    const key = relayFanoutKey(sessionId)
                    const channel = relayFanoutChannel(sessionId)
                    // A subscriber connection cannot run normal commands while
                    // subscribed, so every stream gets its own duplicate. The
                    // override keeps the subscribe command queued until the
                    // connection is ready; ioredis re-subscribes after a
                    // reconnect, so transient errors are not stream failures.
                    const subscriber = this.redis.duplicate({
                        enableOfflineQueue: true,
                    })
                    let live = false
                    let ended = false
                    let watermark = afterSequence ?? -Infinity
                    let buffered: RelayEventEnvelope[] = []

                    const finish = () => {
                        if (ended) return
                        ended = true
                        Queue.endUnsafe(queue)
                    }

                    const emit = (envelope: RelayEventEnvelope) => {
                        if (ended || envelope.sequence <= watermark) return
                        watermark = envelope.sequence
                        Queue.offerUnsafe(queue, envelope)
                    }

                    const onMessage = (
                        received: string,
                        payload: string
                    ): void => {
                        if (received !== channel) return
                        const envelope = decodeEnvelope(payload)
                        if (envelope === null) return
                        if (!live) {
                            buffered.push(envelope)
                            return
                        }
                        emit(envelope)
                    }

                    const onError = (): void => {
                        // ioredis reconnects and restores the subscription.
                        // Pub/sub delivery is at-most-once by design; a gap is
                        // recovered by replay/snapshot on the next call.
                    }

                    const stop = (): void => {
                        finish()
                    }
                    const stops = this.stops.get(sessionId) ?? new Set()
                    stops.add(stop)
                    this.stops.set(sessionId, stops)

                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            const current = this.stops.get(sessionId)
                            current?.delete(stop)
                            if (current?.size === 0) {
                                this.stops.delete(sessionId)
                            }
                            subscriber.off('message', onMessage)
                            subscriber.off('error', onError)
                            subscriber.disconnect()
                        })
                    )

                    subscriber.on('message', onMessage)
                    subscriber.on('error', onError)
                    yield* Effect.tryPromise({
                        try: () => subscriber.subscribe(channel),
                        catch: (cause) => cause,
                    }).pipe(Effect.orDie)

                    const replay = yield* Effect.tryPromise({
                        try: () => this.redis.lrange(key, 0, -1),
                        catch: (cause) => cause,
                    }).pipe(Effect.orDie)

                    for (const raw of replay) {
                        const envelope = decodeEnvelope(raw)
                        if (envelope === null) continue
                        if (
                            afterSequence !== undefined &&
                            envelope.sequence <= afterSequence
                        ) {
                            continue
                        }
                        emit(envelope)
                    }

                    live = true
                    const pending = buffered
                    buffered = []
                    for (const envelope of pending) emit(envelope)

                    yield* Effect.never
                })
            )
        )
    }

    close(sessionId: string): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const stops = this.stops.get(sessionId)
            if (stops !== undefined) {
                this.stops.delete(sessionId)
                for (const stop of stops) stop()
            }
            yield* Effect.tryPromise({
                try: () => this.redis.del(relayFanoutKey(sessionId)),
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.void))
        })
    }

    private ttlMs(envelope: RelayEventEnvelope): number {
        const untilExpiry = envelope.expiresAt - Date.now()
        if (!Number.isFinite(untilExpiry)) return this.maxTtlMs
        return Math.min(
            this.maxTtlMs,
            Math.max(MIN_TTL_MS, untilExpiry + TTL_GRACE_MS)
        )
    }
}

function decodeEnvelope(raw: string): RelayEventEnvelope | null {
    try {
        const value: unknown = JSON.parse(raw)
        if (typeof value !== 'object' || value === null) return null
        const sequence = (value as { readonly sequence?: unknown }).sequence
        return typeof sequence === 'number' && Number.isFinite(sequence)
            ? (value as RelayEventEnvelope)
            : null
    } catch {
        return null
    }
}
