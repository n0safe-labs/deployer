import { Cause, Effect, Queue, Stream } from 'effect'

import type { RuntimeReplicaFanoutTransportError } from './runtime-replica-fanout.errors'
import type {
    RuntimeReplicaFanoutBusPort,
    RuntimeReplicaFanoutEnvelope,
} from './runtime-replica-fanout.port'

type ListenerQueue = Queue.Queue<
    RuntimeReplicaFanoutEnvelope,
    RuntimeReplicaFanoutTransportError | Cause.Done
>

export type FakeRuntimeFanoutBus = RuntimeReplicaFanoutBusPort & {
    readonly published: RuntimeReplicaFanoutEnvelope[]
    readonly emit: (
        channel: string,
        envelope: RuntimeReplicaFanoutEnvelope
    ) => void
    readonly failStreams: (error: RuntimeReplicaFanoutTransportError) => void
    readonly setPublishError: (
        error: RuntimeReplicaFanoutTransportError | null
    ) => void
    readonly setSubscribeError: (
        error: RuntimeReplicaFanoutTransportError | null
    ) => void
    readonly listenerCount: (channel?: string) => number
    readonly cleanupCount: () => number
}

/** In-memory shared bus for runtime fan-out and cache specs. */
export function makeFakeRuntimeFanoutBus(): FakeRuntimeFanoutBus {
    const listeners = new Map<string, Set<ListenerQueue>>()
    const published: RuntimeReplicaFanoutEnvelope[] = []
    let publishError: RuntimeReplicaFanoutTransportError | null = null
    let subscribeError: RuntimeReplicaFanoutTransportError | null = null
    let cleanups = 0

    const emit = (
        channel: string,
        envelope: RuntimeReplicaFanoutEnvelope
    ): void => {
        const set = listeners.get(channel)
        if (set === undefined) return
        for (const queue of set) Queue.offerUnsafe(queue, envelope)
    }

    const bus: FakeRuntimeFanoutBus = {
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
            if (subscribeError !== null) return Stream.fail(subscribeError)
            return Stream.callback<
                RuntimeReplicaFanoutEnvelope,
                RuntimeReplicaFanoutTransportError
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
        failStreams: (error) => {
            subscribeError = error
            for (const set of listeners.values()) {
                for (const queue of set) {
                    Queue.failCauseUnsafe(queue, Cause.fail(error))
                }
            }
            listeners.clear()
        },
        setPublishError: (error) => {
            publishError = error
        },
        setSubscribeError: (error) => {
            subscribeError = error
        },
        listenerCount: (channel) => {
            if (channel !== undefined) {
                return listeners.get(channel)?.size ?? 0
            }
            let count = 0
            for (const set of listeners.values()) count += set.size
            return count
        },
        cleanupCount: () => cleanups,
    }
    return bus
}
