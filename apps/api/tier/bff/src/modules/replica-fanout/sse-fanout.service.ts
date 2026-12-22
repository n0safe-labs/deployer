import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Queue, Stream } from 'effect'

import {
    SseFanoutPublishFailed,
    SseFanoutReplayMissed,
    type SseFanoutTransportError,
} from './sse-fanout.errors'
import {
    SSE_FANOUT_CHANNEL,
    type SseFanoutBusPort,
    type SseFanoutEnvelope,
    type SseFanoutMessage,
    type SseFanoutServiceShape,
    type SseFanoutSubscriptionInput,
} from './sse-fanout.port'
import { parseSseFanoutPayload } from './sse-fanout.rules'

const DEFAULT_REPLAY_LIMIT = 100
const MAX_SEEN_EVENT_IDS = 4_096

type SubscriberQueue = Queue.Queue<
    SseFanoutMessage,
    SseFanoutTransportError | SseFanoutReplayMissed | Cause.Done
>

type ChannelState = {
    readonly ring: SseFanoutMessage[]
    readonly subscribers: Set<SubscriberQueue>
    readonly seenEventIds: Set<string>
}

/**
 * SSE/event fan-out bridge over an injected shared bus.
 *
 * Local subscribers on this replica receive events published locally and
 * events published by peers. Each replica has its own origin id; its own
 * echoed envelopes are ignored. Every channel keeps a bounded replay ring so a
 * reconnect can resume after the last delivered event id; a cursor evicted
 * from the ring fails with `SseFanoutReplayMissed` rather than silently
 * skipping data. Transport failures surface as typed stream errors and
 * subscribers are removed on disconnect.
 */
export class SseFanoutService extends Context.Service<
    SseFanoutService,
    SseFanoutServiceShape
>()('bff/SseFanoutService') {
    static readonly live = class SseFanoutServiceImpl implements SseFanoutServiceShape {
        readonly replicaId: string
        private readonly states = new Map<string, ChannelState>()
        private sequence = 0

        constructor(
            private readonly bus: SseFanoutBusPort,
            replicaId: string = randomUUID(),
            private readonly options: {
                readonly replayLimit?: number
                readonly now?: () => Date
            } = {}
        ) {
            this.replicaId = replicaId
        }

        publish(
            input: Parameters<SseFanoutServiceShape['publish']>[0]
        ): ReturnType<SseFanoutServiceShape['publish']> {
            const self = this
            return Effect.gen(function* () {
                const channel = input.channel ?? SSE_FANOUT_CHANNEL
                self.sequence += 1
                const emittedAt = (
                    self.options.now ?? (() => new Date())
                )().toISOString()
                const envelope: SseFanoutEnvelope = {
                    channel,
                    eventId: randomUUID(),
                    sequence: self.sequence,
                    originReplica: self.replicaId,
                    payload: { event: input.event, data: input.data },
                    emittedAt,
                }
                yield* self.bus.publish(channel, envelope)
                const message = self.messageOf(channel, envelope)
                if (message === null) {
                    return yield* Effect.fail(
                        new SseFanoutPublishFailed({
                            channel,
                            reason: 'SSE payload was malformed.',
                        })
                    )
                }
                const state = self.stateOf(channel)
                self.remember(state, message.eventId)
                self.appendRing(state, message)
                self.fanout(state, message)
                return message
            })
        }

        subscribe(
            input: SseFanoutSubscriptionInput = {}
        ): ReturnType<SseFanoutServiceShape['subscribe']> {
            const self = this
            const channel = input.channel ?? SSE_FANOUT_CHANNEL
            const lastEventId = input.lastEventId ?? null
            const local = Stream.callback<
                SseFanoutMessage,
                SseFanoutTransportError | SseFanoutReplayMissed
            >((queue) =>
                Effect.gen(function* () {
                    const state = self.stateOf(channel)
                    let replay: SseFanoutMessage[] = []
                    if (lastEventId !== null) {
                        const index = state.ring.findIndex(
                            (message) => message.eventId === lastEventId
                        )
                        if (index === -1) {
                            return yield* Effect.fail(
                                new SseFanoutReplayMissed({
                                    channel,
                                    lastEventId,
                                    reason: 'The reconnect cursor is no longer in the bounded replay buffer.',
                                })
                            )
                        }
                        replay = state.ring.slice(index + 1)
                    }
                    state.subscribers.add(queue)
                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            const current = self.states.get(channel)
                            if (current === undefined) return
                            current.subscribers.delete(queue)
                        })
                    )
                    for (const message of replay) {
                        Queue.offerUnsafe(queue, message)
                    }
                })
            )
            const remote = this.bus.subscribe(channel).pipe(
                Stream.tap((envelope) =>
                    Effect.sync(() => {
                        self.ingestRemote(channel, envelope)
                    })
                ),
                Stream.filter(() => false)
            )
            return Stream.merge(local, remote)
        }

        subscriberCount(channel: string = SSE_FANOUT_CHANNEL): number {
            return this.states.get(channel)?.subscribers.size ?? 0
        }

        latestCursor(channel: string = SSE_FANOUT_CHANNEL): string | null {
            const ring = this.states.get(channel)?.ring ?? []
            return ring[ring.length - 1]?.eventId ?? null
        }

        private stateOf(channel: string): ChannelState {
            const existing = this.states.get(channel)
            if (existing !== undefined) return existing
            const created: ChannelState = {
                ring: [],
                subscribers: new Set(),
                seenEventIds: new Set(),
            }
            this.states.set(channel, created)
            return created
        }

        private messageOf(
            channel: string,
            envelope: SseFanoutEnvelope
        ): SseFanoutMessage | null {
            const payload = parseSseFanoutPayload(envelope.payload)
            if (payload === null) return null
            return {
                channel,
                eventId: envelope.eventId,
                sequence: envelope.sequence,
                originReplica: envelope.originReplica,
                event: payload.event,
                data: payload.data,
                emittedAt: envelope.emittedAt,
            }
        }

        private ingestRemote(
            channel: string,
            envelope: SseFanoutEnvelope
        ): void {
            if (envelope.originReplica === this.replicaId) return
            const state = this.stateOf(channel)
            if (state.seenEventIds.has(envelope.eventId)) return
            const message = this.messageOf(channel, envelope)
            if (message === null) return
            this.remember(state, message.eventId)
            this.appendRing(state, message)
            this.fanout(state, message)
        }

        private appendRing(
            state: ChannelState,
            message: SseFanoutMessage
        ): void {
            state.ring.push(message)
            const limit = Math.max(
                1,
                Math.trunc(this.options.replayLimit ?? DEFAULT_REPLAY_LIMIT)
            )
            if (state.ring.length > limit) {
                state.ring.splice(0, state.ring.length - limit)
            }
        }

        private remember(state: ChannelState, eventId: string): void {
            if (state.seenEventIds.has(eventId)) return
            state.seenEventIds.add(eventId)
            if (state.seenEventIds.size > MAX_SEEN_EVENT_IDS) {
                const oldest = state.seenEventIds.values().next().value
                if (oldest !== undefined) state.seenEventIds.delete(oldest)
            }
        }

        private fanout(state: ChannelState, message: SseFanoutMessage): void {
            for (const queue of state.subscribers) {
                Queue.offerUnsafe(queue, message)
            }
        }
    }
}
