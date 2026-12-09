import {
    RateLimiter,
    type RateLimitDecision,
    type RateLimiterShape,
    type SlidingWindowOptions,
} from './sliding-window'

import type { RateLimitStoreShape, RateLimitStoreState } from './shared-store'

/**
 * The process-local store, under the same shape a shared one implements.
 *
 * It is what `rateLimit()` already did before Redis existed, made explicit so a caller can hold a store value and
 * report `state()` uniformly. It is also the fallback a degraded Redis store delegates to: same window, same max.
 */
export class LocalSlidingWindowStore implements RateLimitStoreShape {
    private readonly limiter: RateLimiterShape

    constructor(options: SlidingWindowOptions) {
        this.limiter = new RateLimiter.live(options)
    }

    consume(key: string): ReturnType<RateLimitStoreShape['consume']> {
        return this.limiter.consume(key)
    }

    state(): RateLimitStoreState {
        return { mode: 'local', reason: null }
    }
}
