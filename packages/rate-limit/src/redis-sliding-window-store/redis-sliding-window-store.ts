import { randomUUID } from 'node:crypto'

import { fromAbortable } from '@n0safe-labs/effect-core'
import { Effect } from 'effect'

import {
    RateLimiter,
    type RateLimitDecision,
    type RateLimiterShape,
} from '../sliding-window/sliding-window'

import type { RateLimitStoreShape, RateLimitStoreState } from '../shared-store'

/**
 * The minimal Redis surface this store needs: `EVAL script numkeys key… arg…`.
 *
 * It is injected rather than imported so `@deployer/rate-limit` stays dependency-free and a host wires whichever
 * client it already runs. The client owns connection handling and timeouts; a rejection is what degrades the store.
 */
export type RedisEvalClient = {
    readonly eval: (
        script: string,
        keys: string[],
        args: (string | number)[]
    ) => Promise<unknown>
}

export type RedisSlidingWindowStoreOptions = {
    readonly client: RedisEvalClient
    /** Sliding window length in milliseconds. */
    readonly windowMs: number
    /** Maximum requests per window per key. */
    readonly max: number
    /** Prefix every Redis key (`rl:<client>`), so one Redis can serve several limiters. */
    readonly keyPrefix?: string
    /** The clock, in epoch milliseconds. */
    readonly now?: () => number
    /**
     * The id that makes this process's sorted-set members distinct.
     *
     * `now + a sequence number` alone collides across replicas in the same millisecond, and a duplicate member
     * overwrites the earlier score — undercounting requests. A random id per store instance removes that.
     */
    readonly instanceId?: string
}

/**
 * ONE atomic Lua script: the sliding-window log lives in a sorted set keyed by request time.
 *
 * `ZREMRANGEBYSCORE` drops everything outside the window, `ZCARD` is the count, and a refusal reads the oldest score
 * to say how long until it leaves the window. A permitted request is `ZADD`ed and the key expires with the window.
 * Running it as one script is what makes the count and the insert atomic across replicas; doing the same calls from
 * the client would let two replicas both read `max - 1` and both add.
 */
export const REDIS_SLIDING_WINDOW_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - windowMs)
local count = redis.call('ZCARD', key)
if count >= max then
    local retryAfterMs = windowMs
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    if oldest[2] ~= nil then
        retryAfterMs = windowMs - (now - tonumber(oldest[2]))
    end
    if retryAfterMs < 0 then retryAfterMs = 0 end
    return {0, retryAfterMs}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return {1, 0, count + 1, max - count - 1}
`

/** A store that counts in Redis, and in this process while Redis is unreachable or answering nonsense. */
export class RedisSlidingWindowStore implements RateLimitStoreShape {
    private readonly fallback: RateLimiterShape
    private readonly now: () => number
    private readonly instanceId: string
    private sequence = 0
    /** Non-null while the process-local fallback is enforcing the limit. */
    private degradedReason: string | null = null

    constructor(private readonly options: RedisSlidingWindowStoreOptions) {
        this.fallback = new RateLimiter.live({
            windowMs: options.windowMs,
            max: options.max,
            now: options.now,
        })
        this.now = options.now ?? Date.now
        this.instanceId = options.instanceId ?? randomUUID()
    }

    state(): RateLimitStoreState {
        return this.degradedReason === null
            ? { mode: 'redis', reason: null }
            : { mode: 'redis-degraded', reason: this.degradedReason }
    }

    consume(key: string): ReturnType<RateLimitStoreShape['consume']> {
        return Effect.gen({ self: this }, function* () {
            const now = this.now()
            const keyForRedis =
                this.options.keyPrefix === undefined ||
                this.options.keyPrefix === ''
                    ? key
                    : `${this.options.keyPrefix}:${key}`
            const member = `${this.instanceId}:${String(now)}:${String(++this.sequence)}`

            const reply = yield* fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    const value = await this.options.client.eval(
                        REDIS_SLIDING_WINDOW_SCRIPT,
                        [keyForRedis],
                        [now, this.options.windowMs, this.options.max, member]
                    )
                    signal.throwIfAborted()
                    return value
                },
                (cause) => cause
            )

            const decision = parseRedisDecision(reply)
            if (decision === null) {
                this.degradedReason = `Redis returned a malformed sliding-window reply: ${describe(reply)}`
                return this.fallback.consumeNow(key)
            }
            // A later successful call is the recovery signal; the next request counts in Redis again.
            this.degradedReason = null
            return decision
        }).pipe(
            Effect.catch((cause: unknown) =>
                Effect.sync(() => {
                    this.degradedReason = `Redis sliding-window call failed: ${describe(cause)}`
                    // Same window/max, never fail-open: an unreachable store must not lift the limit.
                    return this.fallback.consumeNow(key)
                })
            )
        )
    }
}

/** A Redis reply is `{allowed, retryAfterMs, count, remaining}`; anything else cannot be trusted as a decision. */
function parseRedisDecision(reply: unknown): RateLimitDecision | null {
    if (!Array.isArray(reply) || reply.length < 2) return null
    const allowed = Number(reply[0])
    const retryAfterMs = Number(reply[1])
    if (!Number.isFinite(allowed) || !Number.isFinite(retryAfterMs)) return null

    if (allowed === 1) {
        const remaining = Number(reply[3])
        return {
            allowed: true,
            remaining: Number.isFinite(remaining)
                ? Math.max(0, Math.trunc(remaining))
                : 0,
        }
    }
    if (allowed === 0)
        return { allowed: false, retryAfterMs: Math.max(0, retryAfterMs) }
    return null
}

function describe(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'string') return cause
    return 'unknown error'
}
