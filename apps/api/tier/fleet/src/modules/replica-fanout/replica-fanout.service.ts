import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Queue, Stream } from 'effect'

import type { ReplicaFanoutTransportError } from './replica-fanout.errors'
import type {
    ReplicaFanoutBus,
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransport,
} from './replica-fanout.port'

const MAX_SEEN_EVENT_IDS = 4_096

type SubscriberQueue = Queue.Queue<
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransportError | Cause.Done
>

export type ReplicaFanoutServiceShape = ReplicaFanoutBus & {
    /** Number of local stream subscribers, optionally for one channel. */
    readonly subscriberCount: (channel?: string) => number
}

/**
 * Shared fan-out bus over an injected transport.
 *
 * Local publishes are delivered to local subscribers and then to the transport.
 * Envelopes echoed back with this replica's own origin are dropped, and remote
 * event ids/sequences are deduplicated so a reconnecting transport cannot
 * double-deliver. Transport failures surface on the stream as typed errors; a
 * failed publish never reports a local success.
 */
export class ReplicaFanoutService extends Context.Service<
    ReplicaFanoutService,
    ReplicaFanoutServiceShape
>()('fleet/ReplicaFanoutService') {
    static readonly live = class ReplicaFanoutServiceImpl implements ReplicaFanoutServiceShape {
        readonly replicaId: string
        private readonly subscribers = new Map<string, Set<SubscriberQueue>>()
        private readonly seenEventIds = new Set<string>()
        private readonly lastSequenceByOrigin = new Map<string, number>()
        private sequence = 0

        constructor(
            private readonly transport: ReplicaFanoutTransport,
            replicaId: string = randomUUID(),
            private readonly now: () => Date = () => new Date()
        ) {
            this.replicaId = replicaId
        }

        publish(
            input: Parameters<ReplicaFanoutBus['publish']>[0]
        ): ReturnType<ReplicaFanoutBus['publish']> {
            const self = this
            return Effect.gen(function* () {
                self.sequence += 1
                const envelope: ReplicaFanoutEnvelope = {
                    channel: input.channel,
                    eventId: input.eventId ?? randomUUID(),
                    sequence: self.sequence,
                    originReplica: self.replicaId,
                    payload: input.payload,
                    emittedAt: self.now().toISOString(),
                }
                yield* self.transport.publish(input.channel, envelope)
                self.rememberEventId(envelope.eventId)
                self.fanout(input.channel, envelope)
                return envelope
            })
        }

        subscribe(channel: string): ReturnType<ReplicaFanoutBus['subscribe']> {
            const self = this
            const local = Stream.callback<
                ReplicaFanoutEnvelope,
                ReplicaFanoutTransportError
            >((queue) =>
                Effect.gen(function* () {
                    let set = self.subscribers.get(channel)
                    if (set === undefined) {
                        set = new Set()
                        self.subscribers.set(channel, set)
                    }
                    set.add(queue)
                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            const current = self.subscribers.get(channel)
                            if (current === undefined) return
                            current.delete(queue)
                            if (current.size === 0) {
                                self.subscribers.delete(channel)
                            }
                        })
                    )
                })
            )
            const remote = this.transport.subscribe(channel).pipe(
                Stream.tap((envelope) =>
                    Effect.sync(() => {
                        self.acceptRemote(channel, envelope)
                    })
                ),
                Stream.filter(() => false)
            )
            return Stream.merge(local, remote)
        }

        subscriberCount(channel?: string): number {
            if (channel !== undefined) {
                return this.subscribers.get(channel)?.size ?? 0
            }
            let count = 0
            for (const set of this.subscribers.values()) count += set.size
            return count
        }

        private fanout(channel: string, envelope: ReplicaFanoutEnvelope): void {
            const set = this.subscribers.get(channel)
            if (set === undefined) return
            for (const queue of set) {
                Queue.offerUnsafe(queue, envelope)
            }
        }

        private acceptRemote(
            channel: string,
            envelope: ReplicaFanoutEnvelope
        ): void {
            if (envelope.originReplica === this.replicaId) return
            if (this.seenEventIds.has(envelope.eventId)) return
            const last =
                this.lastSequenceByOrigin.get(envelope.originReplica) ?? 0
            if (envelope.sequence <= last) return
            this.lastSequenceByOrigin.set(
                envelope.originReplica,
                envelope.sequence
            )
            this.rememberEventId(envelope.eventId)
            this.fanout(channel, envelope)
        }

        private rememberEventId(eventId: string): void {
            if (this.seenEventIds.has(eventId)) return
            this.seenEventIds.add(eventId)
            if (this.seenEventIds.size > MAX_SEEN_EVENT_IDS) {
                const oldest = this.seenEventIds.values().next().value
                if (oldest !== undefined) this.seenEventIds.delete(oldest)
            }
        }
    }
}
