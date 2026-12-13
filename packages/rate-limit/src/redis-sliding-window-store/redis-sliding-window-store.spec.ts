import { call, os } from '@orpc/server'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { LocalSlidingWindowStore } from '../local-sliding-window-store'
import { rateLimit } from '../orpc-middleware/orpc-middleware'
import {
    REDIS_SLIDING_WINDOW_SCRIPT,
    RedisSlidingWindowStore,
    type RedisEvalClient,
} from './redis-sliding-window-store'

import type { RateLimitStoreShape } from '../shared-store'

type EvalCall = {
    readonly script: string
    readonly keys: string[]
    readonly args: (string | number)[]
}

/**
 * An in-memory stand-in for the Lua script, so the spec exercises the store's decisions rather than a mock's
 * return values. `failNext` makes the next call reject, modelling an unreachable Redis.
 */
class FakeRedis implements RedisEvalClient {
    readonly calls: EvalCall[] = []
    failNext = false
    malformedNext = false
    private readonly windows = new Map<string, number[]>()

    eval(
        script: string,
        keys: string[],
        args: (string | number)[]
    ): Promise<unknown> {
        this.calls.push({ script, keys, args })
        if (this.failNext) {
            this.failNext = false
            return Promise.reject(new Error('connection refused'))
        }
        if (this.malformedNext) {
            this.malformedNext = false
            return Promise.resolve({ nonsense: true })
        }
        const now = Number(args[0])
        const windowMs = Number(args[1])
        const max = Number(args[2])
        const key = keys[0] ?? ''
        const recent = (this.windows.get(key) ?? []).filter(
            (timestamp) => now - timestamp < windowMs
        )
        if (recent.length >= max) {
            const oldest = recent[0] ?? now
            return Promise.resolve([0, Math.max(0, windowMs - (now - oldest))])
        }
        recent.push(now)
        this.windows.set(key, recent)
        return Promise.resolve([1, 0, recent.length, max - recent.length])
    }
}

function storeAt(
    client: RedisEvalClient,
    options: { windowMs: number; max: number; keyPrefix?: string } = {
        windowMs: 1_000,
        max: 2,
    }
) {
    let clock = 1_000
    const store = new RedisSlidingWindowStore({
        client,
        now: () => clock,
        instanceId: 'test-instance',
        ...options,
    })
    return {
        store,
        tick: (ms: number) => {
            clock += ms
        },
    }
}

const consume = (store: RateLimitStoreShape, key: string) =>
    Effect.runPromise(store.consume(key))

describe('RedisSlidingWindowStore', () => {
    it('allows up to max, then refuses with how long until the oldest request leaves', async () => {
        const redis = new FakeRedis()
        const { store, tick } = storeAt(redis)

        expect(await consume(store, 'client-a')).toEqual({
            allowed: true,
            remaining: 1,
        })
        tick(100)
        expect(await consume(store, 'client-a')).toEqual({
            allowed: true,
            remaining: 0,
        })
        tick(100)
        expect(await consume(store, 'client-a')).toEqual({
            allowed: false,
            // The first request was at t=1000, so it leaves the 1000 ms window at t=2000; we are at t=1200.
            retryAfterMs: 800,
        })
        expect(store.state()).toEqual({ mode: 'redis', reason: null })
    })

    it('counts each key on its own', async () => {
        const { store } = storeAt(new FakeRedis(), { windowMs: 1_000, max: 1 })

        expect((await consume(store, 'a')).allowed).toBe(true)
        expect((await consume(store, 'b')).allowed).toBe(true)
        expect((await consume(store, 'a')).allowed).toBe(false)
    })

    it('runs the one script with the window key and the decision arguments', async () => {
        const redis = new FakeRedis()
        const { store } = storeAt(redis, {
            windowMs: 1_000,
            max: 2,
            keyPrefix: 'rl',
        })

        await consume(store, '203.0.113.7')

        expect(redis.calls).toHaveLength(1)
        const call = redis.calls[0]
        expect(call?.script).toBe(REDIS_SLIDING_WINDOW_SCRIPT)
        expect(call?.script).toContain('ZREMRANGEBYSCORE')
        expect(call?.script).toContain('ZCARD')
        expect(call?.script).toContain('ZADD')
        expect(call?.script).toContain('PEXPIRE')
        expect(call?.keys).toEqual(['rl:203.0.113.7'])
        expect(call?.args).toEqual([
            1_000,
            1_000,
            2,
            expect.stringContaining('test-instance:1000:'),
        ])
    })

    it('uses the bare key when no prefix is configured', async () => {
        const redis = new FakeRedis()
        const { store } = storeAt(redis)
        await consume(store, 'client-a')
        expect(redis.calls[0]?.keys).toEqual(['client-a'])
    })

    it('falls back to the process-local limiter on a rejected call, with the same window and max', async () => {
        const redis = new FakeRedis()
        redis.failNext = true
        const { store } = storeAt(redis)

        // Redis rejected: the request is counted locally (1 of 2) and the state says why.
        expect(await consume(store, 'a')).toEqual({
            allowed: true,
            remaining: 1,
        })
        expect(store.state()).toMatchObject({
            mode: 'redis-degraded',
            reason: expect.stringContaining('connection refused'),
        })

        // Every subsequent request keeps falling back until Redis answers again.
        redis.failNext = true
        expect(await consume(store, 'a')).toEqual({
            allowed: true,
            remaining: 0,
        })
        redis.failNext = true
        expect(await consume(store, 'a')).toEqual({
            allowed: false,
            retryAfterMs: expect.any(Number),
        })

        // A later successful call recovers the shared store.
        expect((await consume(store, 'a')).allowed).toBe(true)
        expect(store.state()).toEqual({ mode: 'redis', reason: null })
    })

    it('degrades on a malformed reply instead of trusting it', async () => {
        const redis = new FakeRedis()
        redis.malformedNext = true
        const { store } = storeAt(redis)

        expect((await consume(store, 'a')).allowed).toBe(true)
        expect(store.state()).toMatchObject({
            mode: 'redis-degraded',
            reason: expect.stringContaining('malformed'),
        })
    })

    it('reports local mode from the process-local store', async () => {
        const store = new LocalSlidingWindowStore({ windowMs: 1_000, max: 1 })
        expect(store.state()).toEqual({ mode: 'local', reason: null })
        expect((await consume(store, 'a')).allowed).toBe(true)
    })
})

describe('rateLimit with a shared store', () => {
    it('refuses through the store with TOO_MANY_REQUESTS (429)', async () => {
        const consumeStore = vi.fn(() =>
            Effect.succeed({ allowed: false as const, retryAfterMs: 1_000 })
        )
        const store: RateLimitStoreShape = {
            consume: consumeStore,
            state: () => ({ mode: 'redis', reason: null }),
        }
        const procedure = os
            .$context<{ request: Request }>()
            .use(rateLimit({ windowMs: 60_000, max: 1, store }))
            .handler(() => 'ok' as const)

        await expect(
            call(procedure, undefined, {
                context: {
                    request: new Request('http://deployer.localhost', {
                        headers: { 'x-forwarded-for': '203.0.113.7' },
                    }),
                },
            })
        ).rejects.toMatchObject({
            code: 'TOO_MANY_REQUESTS',
            data: expect.objectContaining({ statusCode: 429 }),
        })
        expect(consumeStore).toHaveBeenCalledWith('203.0.113.7')
    })

    it('lets an allowed request reach the handler through the same store', async () => {
        const store: RateLimitStoreShape = {
            consume: () => Effect.succeed({ allowed: true, remaining: 0 }),
            state: () => ({ mode: 'redis', reason: null }),
        }
        const procedure = os
            .$context<{ request: Request }>()
            .use(rateLimit({ windowMs: 60_000, max: 1, store }))
            .handler(() => 'ok' as const)

        await expect(
            call(procedure, undefined, {
                context: {
                    request: new Request('http://deployer.localhost'),
                },
            })
        ).resolves.toBe('ok')
    })
})
