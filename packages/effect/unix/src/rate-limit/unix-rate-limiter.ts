import type { Effect } from 'effect'

import type { RateLimitUnavailableError } from './rate-limit.errors'

/**
 * What the rate limiter sees for one authenticated request.
 *
 * Keyed only from the verified principal and request metadata: the transport
 * never passes a bearer token, authorization header, raw header map, body,
 * query string or client IP here. A limiter must derive its key from the
 * workload identifiers in this input.
 */
export type UnixRateLimitInput = {
    readonly workloadId: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly projectId: string
    readonly environment: string
    readonly node: string
    readonly method: string
    readonly pathname: string
    readonly procedure: string
    /** Non-GET/HEAD/OPTIONS: the request can mutate state. */
    readonly mutation: boolean
    /** Whether the policy classified this call as a stream (long-lived) quota. */
    readonly stream: boolean
    readonly requestId: string
}

export type UnixRateLimitGranted = {
    readonly allowed: true
    /** Optional remaining budget in the request window. */
    readonly remaining?: number
    /** Opaque lease id handed back to `release` for concurrency/stream quotas. */
    readonly leaseId?: string
}

export type UnixRateLimitRefused = {
    readonly allowed: false
    /** Milliseconds until another attempt may succeed; drives `retry-after` and the body. */
    readonly retryAfterMs: number
    /** Caller-safe machine code, e.g. `TOO_MANY_REQUESTS` or `QUOTA_EXCEEDED`. */
    readonly code: string
    /** Caller-safe message. */
    readonly message: string
}

export type UnixRateLimitDecision = UnixRateLimitGranted | UnixRateLimitRefused

/** Input to the optional release hook; the same safe input plus the grant's lease. */
export type UnixRateLimitReleaseInput = UnixRateLimitInput & {
    readonly leaseId?: string
}

/**
 * Optional per-workload rate limiter / quota port.
 *
 * `release` is optional so a simple window limiter can omit it; when present
 * the transport invokes it exactly once when the response finishes/closes or
 * the request pipeline ends, so concurrency and stream slots are returned even
 * on errors and aborts. Failures fail closed and are never treated as allowed.
 */
export type UnixRateLimiterShape = {
    readonly check: (
        input: UnixRateLimitInput
    ) => Effect.Effect<UnixRateLimitDecision, RateLimitUnavailableError>
    readonly release?: (
        input: UnixRateLimitReleaseInput
    ) => Effect.Effect<void, RateLimitUnavailableError>
}
