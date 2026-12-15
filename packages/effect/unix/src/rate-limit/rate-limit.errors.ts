/** The caller-safe message the transport sends when the rate limiter is unavailable. */
export const RATE_LIMIT_UNAVAILABLE_MESSAGE = 'The rate limiter is unavailable'

export type RateLimitUnavailableErrorOptions = {
    readonly message?: string
}

/**
 * The optional rate limiter / quota port failed.
 *
 * Every failure is fail-closed: the transport answers 503
 * `RATE_LIMIT_UNAVAILABLE` and never allows the request through. The sink's
 * own message is not echoed to the caller.
 */
export class RateLimitUnavailableError extends Error {
    readonly status = 503
    readonly code = 'RATE_LIMIT_UNAVAILABLE'

    constructor(options: RateLimitUnavailableErrorOptions = {}) {
        super(options.message ?? RATE_LIMIT_UNAVAILABLE_MESSAGE)
        this.name = 'RateLimitUnavailableError'
    }
}
