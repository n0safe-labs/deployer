import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Queue, Result, Stream } from 'effect'

import {
    RUNTIME_REPLICA_FANOUT_CHANNEL,
    type RuntimeReplicaEvent,
    type RuntimeReplicaFanoutBusPort,
    type RuntimeReplicaFanoutEnvelope,
    type RuntimeReplicaFanoutServiceShape,
} from './runtime-replica-fanout.port'

import type { RuntimeReplicaFanoutTransportError } from './runtime-replica-fanout.errors'

const MAX_SEEN_EVENT_IDS = 4_096

type Subscriber = {
    readonly queue: Queue.Queue<
        RuntimeReplicaEvent,
        RuntimeReplicaFanoutTransportError | Cause.Done
    >
    readonly afterSequence: number
}

/**
 * Runtime event-bus fan-out bridge over an injected shared bus.
 *
 * Each replica has its own origin id and sequence counter. Own events are
 * delivered locally once and the transport echo is ignored. Remote events are
 * deduplicated by event id and kept in sequence order per origin; subscribers
 * are cleaned up when their stream ends.
 */
export class RuntimeReplicaFanoutService extends Context.Service<
    RuntimeReplicaFanoutService,
    RuntimeReplicaFanoutServiceShape
>()('runtime/ReplicaFanoutService') {
    static readonly live = class RuntimeReplicaFanoutServiceImpl implements RuntimeReplicaFanoutServiceShape {
        readonly replicaId: string
        private readonly subscribers = new Map<string, Set<Subscriber>>()
        private readonly seenEventIds = new Set<string>()
        private readonly lastSequenceByOrigin = new Map<string, number>()
        private sequence = 0

        constructor(
            private readonly bus: RuntimeReplicaFanoutBusPort,
            replicaId: string = randomUUID(),
            private readonly now: () => Date = () => new Date()
        ) {
            this.replicaId = replicaId
        }

        publish(
            input: Parameters<RuntimeReplicaFanoutServiceShape['publish']>[0]
        ): ReturnType<RuntimeReplicaFanoutServiceShape['publish']> {
            return Effect.gen({ self: this }, function* () {
                this.sequence += 1
                const envelope: RuntimeReplicaFanoutEnvelope = {
                    channel: RUNTIME_REPLICA_FANOUT_CHANNEL,
                    eventId: input.eventId ?? randomUUID(),
                    sequence: this.sequence,
                    originReplica: this.replicaId,
                    payload: {
                        streamKey: input.streamKey,
                        payload: input.payload,
                    },
                    emittedAt: this.now().toISOString(),
                }
                yield* this.bus.publish(envelope.channel, envelope)
                const event: RuntimeReplicaEvent = {
                    streamKey: input.streamKey,
                    eventId: envelope.eventId,
                    sequence: envelope.sequence,
                    originReplica: this.replicaId,
                    payload: input.payload,
                    emittedAt: envelope.emittedAt,
                }
                this.rememberEventId(envelope.eventId)
                this.fanout(event)
                return event
            })
        }

        subscribe(
            input: Parameters<RuntimeReplicaFanoutServiceShape['subscribe']>[0]
        ): ReturnType<RuntimeReplicaFanoutServiceShape['subscribe']> {
            const afterSequence = input.afterSequence ?? 0
            const local = Stream.callback<
                RuntimeReplicaEvent,
                RuntimeReplicaFanoutTransportError
            >((queue) =>
                Effect.gen({ self: this }, function* () {
                    let set = this.subscribers.get(input.streamKey)
                    if (set === undefined) {
                        set = new Set()
                        this.subscribers.set(input.streamKey, set)
                    }
                    const subscriber: Subscriber = { queue, afterSequence }
                    set.add(subscriber)
                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            const current = this.subscribers.get(
                                input.streamKey
                            )
                            if (current === undefined) return
                            current.delete(subscriber)
                            if (current.size === 0) {
                                this.subscribers.delete(input.streamKey)
                            }
                        })
                    )
                })
            )
            const remote = this.bus
                .subscribe(RUNTIME_REPLICA_FANOUT_CHANNEL)
                .pipe(
                    Stream.filterMap((envelope) => {
                        this.acceptRemote(envelope)
                        return Result.fail(undefined)
                    })
                )
            return Stream.merge(local, remote)
        }

        subscriberCount(streamKey?: string): number {
            if (streamKey !== undefined) {
                return this.subscribers.get(streamKey)?.size ?? 0
            }
            let count = 0
            for (const set of this.subscribers.values()) count += set.size
            return count
        }

        private eventOf(
            envelope: RuntimeReplicaFanoutEnvelope
        ): RuntimeReplicaEvent | null {
            if (
                envelope.payload === null ||
                typeof envelope.payload !== 'object'
            ) {
                return null
            }
            const payload = envelope.payload as Record<string, unknown>
            if (
                typeof payload.streamKey !== 'string' ||
                payload.streamKey === ''
            ) {
                return null
            }
            return {
                streamKey: payload.streamKey,
                eventId: envelope.eventId,
                sequence: envelope.sequence,
                originReplica: envelope.originReplica,
                payload: payload.payload,
                emittedAt: envelope.emittedAt,
            }
        }

        private acceptRemote(envelope: RuntimeReplicaFanoutEnvelope): void {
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
            const event = this.eventOf(envelope)
            if (event !== null) this.fanout(event)
        }

        private fanout(event: RuntimeReplicaEvent): void {
            const set = this.subscribers.get(event.streamKey)
            if (set === undefined) return
            for (const subscriber of set) {
                if (event.sequence <= subscriber.afterSequence) continue
                Queue.offerUnsafe(subscriber.queue, event)
            }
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
