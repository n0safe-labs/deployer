import { Cause, Effect, Exit, Fiber, Queue, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    SseFanoutPublishFailed,
    SseFanoutReplayMissed,
    SseFanoutUnavailable,
} from './sse-fanout.errors'
import {
    SSE_FANOUT_CHANNEL,
    type SseFanoutBusPort,
    type SseFanoutEnvelope,
    type SseFanoutMessage,
    type SseFanoutServiceShape,
    type SseFanoutTransportError,
} from './sse-fanout.port'
import { formatSseFanoutFrame } from './sse-fanout.rules'
import { SseFanoutService } from './sse-fanout.service'

type ListenerQueue = Queue.Queue<
    SseFanoutEnvelope,
    SseFanoutTransportError | Cause.Done
>

function makeFakeBus() {
    const listeners = new Map<string, Set<ListenerQueue>>()
    let publishError: SseFanoutTransportError | null = null
    let subscribeError: SseFanoutTransportError | null = null
    let cleanupCount = 0
    const emitted: SseFanoutEnvelope[] = []

    const bus: SseFanoutBusPort = {
        publish: (channel, envelope) =>
            Effect.gen(function* () {
                if (publishError !== null) {
                    return yield* Effect.fail(publishError)
                }
                emitted.push(envelope)
                const set = listeners.get(channel)
                if (set !== undefined) {
                    for (const queue of set) Queue.offerUnsafe(queue, envelope)
                }
            }),
        subscribe: (channel) => {
            if (subscribeError !== null) return Stream.fail(subscribeError)
            return Stream.callback<SseFanoutEnvelope, SseFanoutTransportError>(
                (queue) =>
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
                                if (current.size === 0)
                                    listeners.delete(channel)
                                cleanupCount += 1
                            })
                        )
                    })
            )
        },
    }

    return {
        bus,
        emitted,
        cleanupCount: () => cleanupCount,
        setPublishError: (error: SseFanoutTransportError | null) => {
            publishError = error
        },
        setSubscribeError: (error: SseFanoutTransportError | null) => {
            subscribeError = error
        },
        listenerCount: (channel: string) => listeners.get(channel)?.size ?? 0,
    }
}

async function waitFor(
    predicate: () => boolean,
    timeoutMs = 1_000
): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!predicate()) {
        if (Date.now() > deadline)
            throw new Error('timed out waiting for condition')
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
}

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<E> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected effect failure')
    return Cause.squash(exit.cause) as E
}

function collect(service: SseFanoutServiceShape, channel = SSE_FANOUT_CHANNEL) {
    const messages: SseFanoutMessage[] = []
    const fiber = Effect.runFork(
        Stream.runForEach(service.subscribe({ channel }), (message) =>
            Effect.sync(() => {
                messages.push(message)
            })
        )
    )
    return { messages, fiber }
}

describe('SseFanoutService', () => {
    it('delivers an event published on replica B to a subscriber on replica A', async () => {
        const fake = makeFakeBus()
        const replicaA = new SseFanoutService.live(fake.bus, 'replica-a')
        const replicaB = new SseFanoutService.live(fake.bus, 'replica-b')
        const subscription = collect(replicaA)
        await waitFor(() => replicaA.subscriberCount() === 1)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 1)

        const published = await Effect.runPromise(
            replicaB.publish({
                event: 'deployment.updated',
                data: { deploymentId: 'dep-1' },
            })
        )
        await waitFor(() => subscription.messages.length === 1)
        expect(subscription.messages[0]).toMatchObject({
            eventId: published.eventId,
            event: 'deployment.updated',
            data: { deploymentId: 'dep-1' },
            originReplica: 'replica-b',
        })
        const firstMessage = subscription.messages[0]
        expect(firstMessage).toBeDefined()
        if (firstMessage === undefined) return
        expect(formatSseFanoutFrame(firstMessage)).toContain(
            `id: ${published.eventId}\nevent: deployment.updated\n`
        )
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('delivers own published events once and ignores the transport echo', async () => {
        const fake = makeFakeBus()
        const replicaA = new SseFanoutService.live(fake.bus, 'replica-a')
        const subscription = collect(replicaA)
        await waitFor(() => replicaA.subscriberCount() === 1)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 1)

        await Effect.runPromise(
            replicaA.publish({ event: 'local', data: { n: 1 } })
        )
        await waitFor(() => subscription.messages.length === 1)
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.messages).toHaveLength(1)
        expect(subscription.messages[0]?.originReplica).toBe('replica-a')
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('cleans up subscribers when the client disconnects', async () => {
        const fake = makeFakeBus()
        const replicaA = new SseFanoutService.live(fake.bus, 'replica-a')
        const replicaB = new SseFanoutService.live(fake.bus, 'replica-b')
        const subscription = collect(replicaA)
        await waitFor(() => replicaA.subscriberCount() === 1)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 1)

        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
        await waitFor(() => replicaA.subscriberCount() === 0)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 0)
        expect(fake.cleanupCount()).toBeGreaterThanOrEqual(1)

        await Effect.runPromise(
            replicaB.publish({ event: 'after', data: { n: 2 } })
        )
        expect(subscription.messages).toHaveLength(0)
    })

    it('replays after a cursor and then follows live events', async () => {
        const fake = makeFakeBus()
        const replicaA = new SseFanoutService.live(fake.bus, 'replica-a', {
            replayLimit: 10,
        })
        const replicaB = new SseFanoutService.live(fake.bus, 'replica-b', {
            replayLimit: 10,
        })

        // The first connection sees both events and populates replica B's ring.
        const seen: SseFanoutMessage[] = []
        const firstFiber = Effect.runFork(
            Stream.runForEach(replicaB.subscribe(), (message) =>
                Effect.sync(() => {
                    seen.push(message)
                })
            )
        )
        await waitFor(() => replicaB.subscriberCount() === 1)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 1)
        const first = await Effect.runPromise(
            replicaA.publish({ event: 'e1', data: { n: 1 } })
        )
        const second = await Effect.runPromise(
            replicaA.publish({ event: 'e2', data: { n: 2 } })
        )
        await waitFor(() => seen.length === 2)
        expect(replicaA.latestCursor()).toBe(second.eventId)
        expect(replicaB.latestCursor()).toBe(second.eventId)
        await Effect.runPromise(Fiber.interrupt(firstFiber))
        await waitFor(() => replicaB.subscriberCount() === 0)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 0)

        const messages: SseFanoutMessage[] = []
        const fiber = Effect.runFork(
            Stream.runForEach(
                replicaB.subscribe({ lastEventId: first.eventId }),
                (message) =>
                    Effect.sync(() => {
                        messages.push(message)
                    })
            )
        )
        await waitFor(() => messages.length === 1)
        await waitFor(() => fake.listenerCount(SSE_FANOUT_CHANNEL) === 1)
        expect(messages[0]?.eventId).toBe(second.eventId)

        const third = await Effect.runPromise(
            replicaA.publish({ event: 'e3', data: { n: 3 } })
        )
        await waitFor(() => messages.length === 2)
        expect(messages[1]?.eventId).toBe(third.eventId)
        expect(messages.map((message) => message.event)).toEqual(['e2', 'e3'])
        await Effect.runPromise(Fiber.interrupt(fiber))
    })

    it('fails a reconnect cursor evicted from the bounded replay buffer', async () => {
        const fake = makeFakeBus()
        const replica = new SseFanoutService.live(fake.bus, 'replica-a', {
            replayLimit: 2,
        })
        const first = await Effect.runPromise(
            replica.publish({ event: 'e1', data: { n: 1 } })
        )
        await Effect.runPromise(
            replica.publish({ event: 'e2', data: { n: 2 } })
        )
        await Effect.runPromise(
            replica.publish({ event: 'e3', data: { n: 3 } })
        )
        const error = await failureOf(
            Stream.runCollect(replica.subscribe({ lastEventId: first.eventId }))
        )
        expect(error).toBeInstanceOf(SseFanoutReplayMissed)
    })

    it('surfaces a transport error on the subscription stream', async () => {
        const fake = makeFakeBus()
        const replica = new SseFanoutService.live(fake.bus, 'replica-a')
        fake.setSubscribeError(
            new SseFanoutUnavailable({
                dependency: 'postgres',
                manualPath: 'check the platform database',
                reason: 'listener closed',
            })
        )
        const error = await failureOf(Stream.runCollect(replica.subscribe()))
        expect(error._tag).toBe('SseFanoutUnavailable')
    })

    it('returns a typed publish failure without local delivery', async () => {
        const fake = makeFakeBus()
        const replica = new SseFanoutService.live(fake.bus, 'replica-a')
        const subscription = collect(replica)
        await waitFor(() => replica.subscriberCount() === 1)
        fake.setPublishError(
            new SseFanoutPublishFailed({
                channel: SSE_FANOUT_CHANNEL,
                reason: 'bus down',
            })
        )
        const error = await failureOf(
            replica.publish({ event: 'e1', data: null })
        )
        expect(error._tag).toBe('SseFanoutPublishFailed')
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.messages).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })
})
