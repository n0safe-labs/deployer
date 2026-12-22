import { Cause, Effect, Exit, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    RuntimeReplicaFanoutPublishFailed,
    RuntimeReplicaFanoutUnavailable,
} from './runtime-replica-fanout.errors'
import {
    RUNTIME_REPLICA_FANOUT_CHANNEL,
    type RuntimeReplicaEvent,
    type RuntimeReplicaFanoutServiceShape,
} from './runtime-replica-fanout.port'
import { RuntimeReplicaFanoutService } from './runtime-replica-fanout.service'
import { makeFakeRuntimeFanoutBus } from './runtime-replica-fanout.test-fakes'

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

function collect(
    service: RuntimeReplicaFanoutServiceShape,
    streamKey: string,
    afterSequence = 0
) {
    const events: RuntimeReplicaEvent[] = []
    const fiber = Effect.runFork(
        Stream.runForEach(
            service.subscribe({ streamKey, afterSequence }),
            (event) =>
                Effect.sync(() => {
                    events.push(event)
                })
        )
    )
    return { events, fiber }
}

describe('RuntimeReplicaFanoutService', () => {
    it('fans runtime events across two replicas in sequence order', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const replicaA = new RuntimeReplicaFanoutService.live(bus, 'replica-a')
        const replicaB = new RuntimeReplicaFanoutService.live(bus, 'replica-b')
        const subscription = collect(replicaB, 'deployments')
        await waitFor(() => replicaB.subscriberCount('deployments') === 1)
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_FANOUT_CHANNEL) === 1
        )

        await Effect.runPromise(
            replicaA.publish({
                streamKey: 'deployments',
                payload: { phase: 'started' },
            })
        )
        await Effect.runPromise(
            replicaA.publish({
                streamKey: 'deployments',
                payload: { phase: 'finished' },
            })
        )
        await waitFor(() => subscription.events.length === 2)
        expect(subscription.events.map((event) => event.sequence)).toEqual([
            1, 2,
        ])
        expect(subscription.events.map((event) => event.originReplica)).toEqual(
            ['replica-a', 'replica-a']
        )
        expect(subscription.events[0]).toMatchObject({
            streamKey: 'deployments',
            payload: { phase: 'started' },
        })
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('delivers own events once and ignores the transport echo', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const replicaA = new RuntimeReplicaFanoutService.live(bus, 'replica-a')
        const subscription = collect(replicaA, 'builds')
        await waitFor(() => replicaA.subscriberCount('builds') === 1)
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_FANOUT_CHANNEL) === 1
        )

        await Effect.runPromise(
            replicaA.publish({ streamKey: 'builds', payload: { line: 1 } })
        )
        await waitFor(() => subscription.events.length === 1)
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.events).toHaveLength(1)
        expect(subscription.events[0]?.originReplica).toBe('replica-a')
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('drops duplicate and out-of-order peer events', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const replicaB = new RuntimeReplicaFanoutService.live(bus, 'replica-b')
        const subscription = collect(replicaB, 'deployments')
        await waitFor(() => replicaB.subscriberCount('deployments') === 1)
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_FANOUT_CHANNEL) === 1
        )

        const base = {
            channel: RUNTIME_REPLICA_FANOUT_CHANNEL,
            originReplica: 'replica-a',
            payload: { streamKey: 'deployments', payload: { n: 1 } },
            emittedAt: new Date().toISOString(),
        }
        bus.emit(RUNTIME_REPLICA_FANOUT_CHANNEL, {
            ...base,
            eventId: 'event-2',
            sequence: 2,
        })
        await waitFor(() => subscription.events.length === 1)
        bus.emit(RUNTIME_REPLICA_FANOUT_CHANNEL, {
            ...base,
            eventId: 'event-1',
            sequence: 1,
        })
        bus.emit(RUNTIME_REPLICA_FANOUT_CHANNEL, {
            ...base,
            eventId: 'event-2',
            sequence: 2,
        })
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(subscription.events.map((event) => event.sequence)).toEqual([2])
        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
    })

    it('cleans up subscribers when the stream is interrupted', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const replica = new RuntimeReplicaFanoutService.live(bus, 'replica-a')
        const subscription = collect(replica, 'builds')
        await waitFor(() => replica.subscriberCount('builds') === 1)
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_FANOUT_CHANNEL) === 1
        )

        await Effect.runPromise(Fiber.interrupt(subscription.fiber))
        await waitFor(() => replica.subscriberCount('builds') === 0)
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_FANOUT_CHANNEL) === 0
        )
        expect(bus.cleanupCount()).toBeGreaterThanOrEqual(1)
    })

    it('surfaces a transport error on the stream and a typed publish failure', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const replica = new RuntimeReplicaFanoutService.live(bus, 'replica-a')
        bus.setPublishError(
            new RuntimeReplicaFanoutPublishFailed({
                channel: RUNTIME_REPLICA_FANOUT_CHANNEL,
                reason: 'bus down',
            })
        )
        const publishError = await failureOf(
            replica.publish({ streamKey: 'builds', payload: null })
        )
        expect(publishError._tag).toBe('RuntimeReplicaFanoutPublishFailed')

        bus.setSubscribeError(
            new RuntimeReplicaFanoutUnavailable({
                dependency: 'postgres',
                manualPath: 'check the platform database',
                reason: 'listener closed',
            })
        )
        const streamError = await failureOf(
            Stream.runCollect(replica.subscribe({ streamKey: 'builds' }))
        )
        expect(streamError._tag).toBe('RuntimeReplicaFanoutUnavailable')
    })
})
