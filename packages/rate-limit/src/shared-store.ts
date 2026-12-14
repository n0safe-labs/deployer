import type { Effect } from 'effect'

import type { RateLimitDecision } from './sliding-window/sliding-window'

/**
 * How a limiter is currently counting.
 *
 * - `local`: this process alone, with the in-memory sliding window.
 * - `redis`: a shared Redis sliding-window log is answering, so every replica of the tier sees one budget.
 * - `redis-degraded`: Redis was configured but its last call failed. The process-local limiter is enforcing the
 *   SAME `windowMs`/`max` until a later Redis call succeeds — degraded, never fail-open.
 */
export type RateLimitStoreMode = 'local' | 'redis' | 'redis-degraded'

/** The mode plus why it is degraded (null while healthy). A caller reports this; nothing here hides the failure. */
export type RateLimitStoreState = {
    readonly mode: RateLimitStoreMode
    readonly reason: string | null
}

/**
 * The seam `rateLimit()` accepts, so one middleware serves both a single-node install and a multi-replica tier.
 *
 * `consume` has no error channel: a store that cannot reach its backend must decide the request locally and say so
 * through `state()`. That is what stops an unreachable Redis from turning every request into a 500 or, worse, an
 * allow-all.
 */
export type RateLimitStoreShape = {
    /** Counts one request from `key` and says whether it may proceed. A refused request is not counted. */
    readonly consume: (key: string) => Effect.Effect<RateLimitDecision>
    /** The current counting mode; safe to read at any time (for health output, never to gate a request). */
    readonly state: () => RateLimitStoreState
}
