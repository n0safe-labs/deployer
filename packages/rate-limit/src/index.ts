/**
 * @deployer/rate-limit — a sliding-window rate limiter and the oRPC middleware that applies it.
 *
 * Framework-free except for `rateLimit`, the oRPC middleware.
 */
export { clientKey, readHeader, UNKNOWN_CLIENT } from './client-key'
export { LocalSlidingWindowStore } from './local-sliding-window-store'
export { rateLimit } from './orpc-middleware/orpc-middleware'
export type {
    RateLimitOptions,
    RequestContext,
} from './orpc-middleware/orpc-middleware'
export {
    REDIS_SLIDING_WINDOW_SCRIPT,
    RedisSlidingWindowStore,
} from './redis-sliding-window-store/redis-sliding-window-store'
export type {
    RedisEvalClient,
    RedisSlidingWindowStoreOptions,
} from './redis-sliding-window-store/redis-sliding-window-store'
export type {
    RateLimitStoreMode,
    RateLimitStoreShape,
    RateLimitStoreState,
} from './shared-store'
export { RateLimiter } from './sliding-window/sliding-window'
export type {
    RateLimitDecision,
    RateLimiterShape,
    SlidingWindowOptions,
} from './sliding-window/sliding-window'
