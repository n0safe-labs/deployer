import { Cause, Effect, Queue, Stream } from 'effect'

import type { ReplicaFanoutTransportError } from './replica-fanout.errors'
import type {
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransport,
} from './replica-fanout.port'

type ListenerQueue = Queue.Queue<
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransportError | Cause.Done
>

export type FakeFanoutTransport = ReplicaFanoutTransport & {
    readonly published: ReplicaFanoutEnvelope[]
    readonly emit: (channel: string, envelope: ReplicaFanoutEnvelope) => void
    readonly setPublishError: (
        error: ReplicaFanoutTransportError | null
    ) => void
    readonly setSubscribeError: (
        error: ReplicaFanoutTransportError | null
    ) => void
    readonly failStreams: (error: ReplicaFanoutTransportError) => void
    readonly subscriberCount: (channel?: string) => number
    readonly cleanupCount: () => number
}

/** In-memory pub/sub transport shared by simulated replicas in specs. */
export function makeFakeFanoutTransport(): FakeFanoutTransport {
    const listeners = new Map<string, Set<ListenerQueue>>()
    const published: ReplicaFanoutEnvelope[] = []
    let publishError: ReplicaFanoutTransportError | null = null
    let subscribeError: ReplicaFanoutTransportError | null = null
    let cleanups = 0

    const emit = (channel: string, envelope: ReplicaFanoutEnvelope): void => {
        const set = listeners.get(channel)
        if (set === undefined) return
        for (const queue of set) Queue.offerUnsafe(queue, envelope)
    }

    const transport: FakeFanoutTransport = {
        published,
        emit,
        publish: (channel, envelope) =>
            Effect.gen(function* () {
                if (publishError !== null) {
                    return yield* Effect.fail(publishError)
                }
                published.push(envelope)
                emit(channel, envelope)
            }),
        subscribe: (channel) => {
            if (subscribeError !== null) {
                return Stream.fail(subscribeError)
            }
            return Stream.callback<
                ReplicaFanoutEnvelope,
                ReplicaFanoutTransportError
            >((queue) =>
                Effect.gen(function* () {
                    let set = listeners.get(channel)
                    if (set === undefined) {
                        set = new Set()
                        listeners.set(channel, set)
                    }
                    set.add(queue)
                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            const current = listeners.get(channel)
                            if (current === undefined) return
                            current.delete(queue)
                            if (current.size === 0) listeners.delete(channel)
                            cleanups += 1
                        })
                    )
                })
            )
        },
        setPublishError: (error) => {
            publishError = error
        },
        setSubscribeError: (error) => {
            subscribeError = error
        },
        failStreams: (error) => {
            subscribeError = error
            for (const set of listeners.values()) {
                for (const queue of set) {
                    Queue.failCauseUnsafe(queue, Cause.fail(error))
                }
            }
            listeners.clear()
        },
        subscriberCount: (channel) => {
            if (channel !== undefined) {
                return listeners.get(channel)?.size ?? 0
            }
            let count = 0
            for (const set of listeners.values()) count += set.size
            return count
        },
        cleanupCount: () => cleanups,
    }
    return transport
}
