import { Context, Effect, PubSub, Stream } from 'effect'

import type { RelayEventEnvelope } from '../store/session.types'

/**
 * The Fanout port. Browser event iterators subscribe here; the tunnel pump
 * publishes sealed envelopes. The in-memory implementation keeps a bounded
 * replay ring per session so a browser refresh can resume by sequence.
 *
 * A Redis implementation replaces this seam: publish writes the ciphertext to
 * a per-session channel, subscribe attaches to it, and the ring remains a local
 * acceleration (or moves to Redis lists).
 */
export type SessionFanoutShape = {
    readonly publish: (
        sessionId: string,
        envelope: RelayEventEnvelope
    ) => Effect.Effect<void>
    readonly subscribe: (
        sessionId: string,
        afterSequence?: number
    ) => Effect.Effect<Stream.Stream<RelayEventEnvelope>>
    readonly close: (sessionId: string) => Effect.Effect<void>
}

type FanoutHub = {
    readonly pubsub: PubSub.PubSub<RelayEventEnvelope>
    readonly ring: RelayEventEnvelope[]
}

const REPLAY_LIMIT = 128

export class SessionFanout extends Context.Service<
    SessionFanout,
    SessionFanoutShape
>()('relay/SessionFanout') {
    static readonly live = class MemorySessionFanout implements SessionFanoutShape {
        private readonly hubs = new Map<string, FanoutHub>()

        publish(
            sessionId: string,
            envelope: RelayEventEnvelope
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const hub = yield* this.hub(sessionId)
                if (
                    hub.ring.some(
                        (entry) => entry.sequence === envelope.sequence
                    )
                ) {
                    return
                }
                hub.ring.push(envelope)
                if (hub.ring.length > REPLAY_LIMIT) {
                    hub.ring.splice(0, hub.ring.length - REPLAY_LIMIT)
                }
                yield* PubSub.publish(hub.pubsub, envelope)
            })
        }

        subscribe(
            sessionId: string,
            afterSequence?: number
        ): Effect.Effect<Stream.Stream<RelayEventEnvelope>> {
            return Effect.gen({ self: this }, function* () {
                const hub = yield* this.hub(sessionId)
                const replay =
                    afterSequence === undefined
                        ? []
                        : hub.ring.filter(
                              (envelope) => envelope.sequence > afterSequence
                          )
                return Stream.concat(
                    Stream.fromIterable(replay),
                    Stream.fromPubSub(hub.pubsub)
                )
            })
        }

        close(sessionId: string): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const hub = this.hubs.get(sessionId)
                if (hub === undefined) return
                this.hubs.delete(sessionId)
                yield* PubSub.shutdown(hub.pubsub)
            })
        }

        private hub(sessionId: string): Effect.Effect<FanoutHub> {
            return Effect.gen({ self: this }, function* () {
                const existing = this.hubs.get(sessionId)
                if (existing !== undefined) return existing
                const pubsub = yield* PubSub.unbounded<RelayEventEnvelope>()
                const created: FanoutHub = { pubsub, ring: [] }
                this.hubs.set(sessionId, created)
                return created
            })
        }
    }
}
