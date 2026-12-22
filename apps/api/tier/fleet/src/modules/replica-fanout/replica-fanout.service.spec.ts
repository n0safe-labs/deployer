import { Cause, Effect, Exit, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    ReplicaFanoutPublishFailed,
    ReplicaFanoutUnavailable,
} from './replica-fanout.errors'
import {
    REPLICA_FANOUT_CHANNELS,
    type ReplicaFanoutEnvelope,
} from './replica-fanout.port'
import {
    ReplicaFanoutService,
    type ReplicaFanoutServiceShape,
} from './replica-fanout.service'
import { makeFakeFanoutTransport } from './replica-fanout.test-fakes'

const CHANNEL = REPLICA_FANOUT_CHANNELS.events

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

function collect(service: ReplicaFanoutServiceShape, channel: string) {
    const events: ReplicaFanoutEnvelope[] = []
    const fiber = Effect.runFork(
        Stream.runForEach(service.subscribe(channel), (event) =>
            Effect.sync(() => {
                events.push(event)
            })
        )
    )
    return { events, fiber }
}

describe('ReplicaFanoutService', () => {
    it('fans an event published on one replica out to subscribers on another', async () => {
        const transport = makeFakeFanoutTransport()
        const replicaA = new ReplicaFanoutService.live(transport, 'replica-a')
        const replicaB = new ReplicaFanoutService.live(transport, 'replica-b')
        const subscription = collect(replicaB, CHANNEL)
        await waitFor(() => replicaB.subscriberCount(CHANNEL) === 1)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        const published = await Effect.runPromise(
            replicaA.publish({
                channel: CHANNEL,
                payload: { deploymentId: 'dep-1' },
            })
        )
        await waitFor(() => subscription.events.length === 1)
        expect(subscription.events[0]).toMatchObject({
            channel: CHANNEL,
            eventId: published.eventId,
            sequence: 1,
            originReplica: 'replica-a',
            payload: { deploymentId: 'dep-1' },
        })
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('delivers an own event once and drops the transport echo', async () => {
        const transport = makeFakeFanoutTransport()
        const replicaA = new ReplicaFanoutService.live(transport, 'replica-a')
        const subscription = collect(replicaA, CHANNEL)
        await waitFor(() => replicaA.subscriberCount(CHANNEL) === 1)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        await Effect.runPromise(
            replicaA.publish({ channel: CHANNEL, payload: { n: 1 } })
        )
        await waitFor(() => subscription.events.length === 1)
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.events).toHaveLength(1)
        expect(subscription.events[0]?.originReplica).toBe('replica-a')
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('keeps sequence ordering per origin and ignores duplicates', async () => {
        const transport = makeFakeFanoutTransport()
        const replicaA = new ReplicaFanoutService.live(transport, 'replica-a')
        const replicaB = new ReplicaFanoutService.live(transport, 'replica-b')
        const subscription = collect(replicaB, CHANNEL)
        await waitFor(() => replicaB.subscriberCount(CHANNEL) === 1)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        await Effect.runPromise(
            replicaA.publish({ channel: CHANNEL, payload: { n: 1 } })
        )
        await Effect.runPromise(
            replicaA.publish({ channel: CHANNEL, payload: { n: 2 } })
        )
        await Effect.runPromise(
            replicaA.publish({ channel: CHANNEL, payload: { n: 3 } })
        )
        await waitFor(() => subscription.events.length === 3)
        expect(subscription.events.map((event) => event.sequence)).toEqual([
            1, 2, 3,
        ])

        // An older sequence and a replayed event id are both dropped.
        transport.emit(CHANNEL, {
            channel: CHANNEL,
            eventId: 'stale-event',
            sequence: 2,
            originReplica: 'replica-a',
            payload: { n: 'stale' },
            emittedAt: new Date().toISOString(),
        })
        transport.emit(CHANNEL, subscription.events[0] as ReplicaFanoutEnvelope)
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.events).toHaveLength(3)
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('cleans up subscribers when their stream is interrupted', async () => {
        const transport = makeFakeFanoutTransport()
        const replica = new ReplicaFanoutService.live(transport, 'replica-a')
        const subscription = collect(replica, CHANNEL)
        await waitFor(() => replica.subscriberCount(CHANNEL) === 1)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
        await waitFor(() => replica.subscriberCount(CHANNEL) === 0)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 0)
        expect(transport.cleanupCount()).toBeGreaterThanOrEqual(1)

        await Effect.runPromise(
            replica.publish({ channel: CHANNEL, payload: { after: true } })
        )
        expect(subscription.events).toHaveLength(0)
    })

    it('reports typed publish failure and does not deliver locally', async () => {
        const transport = makeFakeFanoutTransport()
        const replica = new ReplicaFanoutService.live(transport, 'replica-a')
        const subscription = collect(replica, CHANNEL)
        await waitFor(() => replica.subscriberCount(CHANNEL) === 1)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        transport.setPublishError(
            new ReplicaFanoutPublishFailed({
                channel: CHANNEL,
                reason: 'transport down',
            })
        )
        const error = await failureOf(
            replica.publish({ channel: CHANNEL, payload: { n: 1 } })
        )
        expect(error._tag).toBe('ReplicaFanoutPublishFailed')
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.events).toHaveLength(0)
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('surfaces a transport loss as a typed error on the stream', async () => {
        const transport = makeFakeFanoutTransport()
        const replica = new ReplicaFanoutService.live(transport, 'replica-a')
        const subscription = collect(replica, CHANNEL)
        await waitFor(() => transport.subscriberCount(CHANNEL) === 1)

        const cause = new ReplicaFanoutUnavailable({
            dependency: 'postgres',
            manualPath: 'check the platform database',
            reason: 'listener connection closed',
        })
        transport.failStreams(cause)
        await new Promise((resolve) => setTimeout(resolve, 25))

        const error = await failureOf(
            Stream.runCollect(replica.subscribe(CHANNEL))
        )
        expect(error._tag).toBe('ReplicaFanoutUnavailable')
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })
})
