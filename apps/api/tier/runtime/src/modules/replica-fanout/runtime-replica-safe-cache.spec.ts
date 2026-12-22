import { Cause, Effect, Exit, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import { RuntimeReplicaStaleFence } from './runtime-replica-fanout.errors'
import { RUNTIME_REPLICA_CACHE_CHANNEL } from './runtime-replica-fanout.port'
import { makeFakeRuntimeFanoutBus } from './runtime-replica-fanout.test-fakes'
import { RuntimeReplicaSafeCache } from './runtime-replica-safe-cache'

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

describe('RuntimeReplicaSafeCache', () => {
    it('invalidates a peer entry across the shared bus and fences stale writes', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const cacheA = new RuntimeReplicaSafeCache.live(bus, 'replica-a')
        const cacheB = new RuntimeReplicaSafeCache.live(bus, 'replica-b')
        await Effect.runPromise(
            cacheB.set({
                namespace: 'runtime',
                key: 'stream:1',
                value: { cursor: 4 },
                epoch: 1,
            })
        )
        const listener = Effect.runFork(cacheB.listen())
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_CACHE_CHANNEL) === 1
        )

        await Effect.runPromise(
            cacheA.set({
                namespace: 'runtime',
                key: 'stream:1',
                value: { cursor: 5 },
                epoch: 2,
            })
        )
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(
            await Effect.runPromise(cacheB.get('runtime', 'stream:1'))
        ).toBeNull()

        const stale = await failureOf(
            cacheB.set({
                namespace: 'runtime',
                key: 'stream:1',
                value: { cursor: 6 },
                epoch: 1,
            })
        )
        expect(stale).toBeInstanceOf(RuntimeReplicaStaleFence)
        await Effect.runPromise(Fiber.interrupt(listener))
    })

    it('does not serve cached data after a peer delete broadcast', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const cacheA = new RuntimeReplicaSafeCache.live(bus, 'replica-a')
        const cacheB = new RuntimeReplicaSafeCache.live(bus, 'replica-b')
        await Effect.runPromise(
            cacheB.set({
                namespace: 'runtime',
                key: 'stream:2',
                value: 'cached',
                epoch: 1,
            })
        )
        const listener = Effect.runFork(cacheB.listen())
        await waitFor(
            () => bus.listenerCount(RUNTIME_REPLICA_CACHE_CHANNEL) === 1
        )
        await Effect.runPromise(
            cacheA.set({
                namespace: 'runtime',
                key: 'stream:2',
                value: 'new',
                epoch: 2,
            })
        )
        await Effect.runPromise(
            cacheA.delete({
                namespace: 'runtime',
                key: 'stream:2',
                epoch: 3,
            })
        )
        await new Promise((resolve) => setTimeout(resolve, 25))
        expect(
            await Effect.runPromise(cacheB.get('runtime', 'stream:2'))
        ).toBeNull()
        await Effect.runPromise(Fiber.interrupt(listener))
    })

    it('refuses a stale local write', async () => {
        const bus = makeFakeRuntimeFanoutBus()
        const cache = new RuntimeReplicaSafeCache.live(bus, 'replica-a')
        await Effect.runPromise(
            cache.set({
                namespace: 'runtime',
                key: 'k',
                value: 10,
                epoch: 4,
            })
        )
        const error = await failureOf(
            cache.set({
                namespace: 'runtime',
                key: 'k',
                value: 11,
                epoch: 3,
            })
        )
        expect(error._tag).toBe('RuntimeReplicaStaleFence')
        expect(
            await Effect.runPromise(cache.get('runtime', 'k'))
        ).toMatchObject({ epoch: 4, value: 10 })
    })
})
