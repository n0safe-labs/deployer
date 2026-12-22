import { Cause, Effect, Exit, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import { ReplicaStaleFence } from './replica-fanout.errors'
import { REPLICA_FANOUT_CHANNELS } from './replica-fanout.port'
import { ReplicaFanoutService } from './replica-fanout.service'
import { makeFakeFanoutTransport } from './replica-fanout.test-fakes'
import { ReplicaSafeCache } from './replica-safe-cache'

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

function makeReplicaCaches() {
    const transport = makeFakeFanoutTransport()
    const busA = new ReplicaFanoutService.live(transport, 'replica-a')
    const busB = new ReplicaFanoutService.live(transport, 'replica-b')
    const cacheA = new ReplicaSafeCache.live(
        busA,
        () => new Date('2026-12-22T00:00:00Z')
    )
    const cacheB = new ReplicaSafeCache.live(
        busB,
        () => new Date('2026-12-22T00:00:01Z')
    )
    return { transport, busA, busB, cacheA, cacheB }
}

describe('ReplicaSafeCache', () => {
    it('invalidates a peer cache entry across the shared bus', async () => {
        const { transport, busB, cacheA, cacheB } = makeReplicaCaches()
        const cacheChannel = REPLICA_FANOUT_CHANNELS.cache
        await Effect.runPromise(
            cacheB.set({
                namespace: 'service',
                key: 'service-1',
                value: { replicas: 1 },
                epoch: 1,
            })
        )
        const listener = Effect.runFork(cacheB.listen())
        await waitFor(() => busB.subscriberCount(cacheChannel) === 1)
        await waitFor(() => transport.subscriberCount(cacheChannel) === 1)

        await Effect.runPromise(
            cacheA.set({
                namespace: 'service',
                key: 'service-1',
                value: { replicas: 2 },
                epoch: 2,
            })
        )
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(
            await Effect.runPromise(cacheB.get('service', 'service-1'))
        ).toBeNull()

        const error = await failureOf(
            cacheB.set({
                namespace: 'service',
                key: 'service-1',
                value: { replicas: 3 },
                epoch: 1,
            })
        )
        expect(error._tag).toBe('ReplicaStaleFence')
        await Effect.runPromise(Fiber.interrupt(listener))
    })

    it('broadcasts a delete invalidation and clears the peer copy', async () => {
        const { transport, busB, cacheA, cacheB } = makeReplicaCaches()
        const cacheChannel = REPLICA_FANOUT_CHANNELS.cache
        await Effect.runPromise(
            cacheB.set({
                namespace: 'service',
                key: 'service-2',
                value: 'cached',
                epoch: 1,
            })
        )
        const listener = Effect.runFork(cacheB.listen())
        await waitFor(() => busB.subscriberCount(cacheChannel) === 1)
        await waitFor(() => transport.subscriberCount(cacheChannel) === 1)
        await Effect.runPromise(
            cacheA.set({
                namespace: 'service',
                key: 'service-2',
                value: 'new',
                epoch: 2,
            })
        )
        await Effect.runPromise(
            cacheA.delete({
                namespace: 'service',
                key: 'service-2',
                epoch: 3,
            })
        )
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(
            await Effect.runPromise(cacheB.get('service', 'service-2'))
        ).toBeNull()
        expect(
            await Effect.runPromise(cacheA.get('service', 'service-2'))
        ).toBeNull()
        await Effect.runPromise(Fiber.interrupt(listener))
    })

    it('refuses a stale local write with ReplicaStaleFence', async () => {
        const { cacheA } = makeReplicaCaches()
        await Effect.runPromise(
            cacheA.set({
                namespace: 'flag',
                key: 'k',
                value: { enabled: true },
                epoch: 5,
            })
        )
        const error = await failureOf(
            cacheA.set({
                namespace: 'flag',
                key: 'k',
                value: { enabled: false },
                epoch: 4,
            })
        )
        expect(error).toBeInstanceOf(ReplicaStaleFence)
        expect(await Effect.runPromise(cacheA.get('flag', 'k'))).toMatchObject({
            epoch: 5,
            value: { enabled: true },
        })
    })

    it('rejects a delete carrying a stale epoch', async () => {
        const { cacheA } = makeReplicaCaches()
        await Effect.runPromise(
            cacheA.set({
                namespace: 'flag',
                key: 'k',
                value: true,
                epoch: 3,
            })
        )
        const error = await failureOf(
            cacheA.delete({ namespace: 'flag', key: 'k', epoch: 2 })
        )
        expect(error._tag).toBe('ReplicaStaleFence')
    })
})
