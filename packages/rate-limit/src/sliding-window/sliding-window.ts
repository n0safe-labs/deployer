import { Context, Effect, Layer } from 'effect'

export type RateLimitDecision =
    | { readonly allowed: true; readonly remaining: number }
    /** `retryAfterMs`: how long until the oldest request leaves the window and one more is allowed. */
    | { readonly allowed: false; readonly retryAfterMs: number }

export type SlidingWindowOptions = {
    /** Sliding window length in milliseconds. */
    readonly windowMs: number
    /** Maximum requests per window per key. */
    readonly max: number
    /** The clock, in epoch milliseconds. */
    readonly now?: () => number
}

export type RateLimiterShape = {
    /** Counts one request from `key` and says whether it may proceed. A refused request is not counted. */
    readonly consume: (key: string) => Effect.Effect<RateLimitDecision>
    /** `consume`, synchronously, for a middleware that has to answer inline. */
    readonly consumeNow: (key: string) => RateLimitDecision
    /** How many keys are being tracked (clients with a request still inside the window). */
    readonly tracked: () => number
}

/**
 * An in-process sliding-window limiter: a key may make `max` requests in any `windowMs`.
 *
 * Process-local by design. For the single-node self-hosted deployment this platform targets that IS the
 * correct scope: a shared store would add a round trip per request to enforce a limit one process already
 * enforces exactly. It becomes wrong the moment the platform runs multi-node, and the fix then is to swap
 * the store, not to widen this one.
 *
 * Keys whose requests have all left the window are forgotten, so the map stays the size of the clients
 * active in one window instead of every client ever seen.
 */
class RateLimiterImpl implements RateLimiterShape {
    private readonly buckets = new Map<string, number[]>()
    private sweptAtMs: number
    private readonly now: () => number

    constructor(private readonly options: SlidingWindowOptions) {
        this.now = options.now ?? Date.now
        this.sweptAtMs = this.now()
    }

    /** Drops idle keys, at most once per window: a request is O(its own bucket), the sweep is amortized. */
    private sweep(at: number): void {
        if (at - this.sweptAtMs < this.options.windowMs) return
        this.sweptAtMs = at
        for (const [key, timestamps] of this.buckets) {
            if (
                timestamps.every(
                    (timestamp) => at - timestamp >= this.options.windowMs
                )
            )
                this.buckets.delete(key)
        }
    }

    consumeNow(key: string): RateLimitDecision {
        const at = this.now()
        this.sweep(at)
        const recent = (this.buckets.get(key) ?? []).filter(
            (timestamp) => at - timestamp < this.options.windowMs
        )
        if (recent.length >= this.options.max) {
            this.buckets.set(key, recent)
            const oldest = recent[0] ?? at
            return {
                allowed: false,
                retryAfterMs: Math.max(
                    0,
                    this.options.windowMs - (at - oldest)
                ),
            }
        }
        recent.push(at)
        this.buckets.set(key, recent)
        return { allowed: true, remaining: this.options.max - recent.length }
    }

    consume(key: string): Effect.Effect<RateLimitDecision> {
        return Effect.sync(() => this.consumeNow(key))
    }

    tracked(): number {
        return this.buckets.size
    }
}

export class RateLimiter extends Context.Service<
    RateLimiter,
    RateLimiterShape
>()('rate-limit/RateLimiter') {
    static readonly live = RateLimiterImpl

    static readonly layer = (options: SlidingWindowOptions) =>
        Layer.sync(RateLimiter, () => new RateLimiter.live(options))
}
