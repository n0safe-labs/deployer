/**
 * A client that went away mid-response is not a platform error.
 *
 * `@standard-server/node` surfaces a closed writable stream as `AbortError: Writable stream closed
 * before it finished writing` — which happens every time a browser closes an event/log stream or
 * navigates away from a page with a streaming panel. Logging it as an internal error fills the
 * alerting channel with noise and hides real failures.
 */
export function isClientAbort(error: unknown): boolean {
    if (!(error instanceof Error)) return false
    if (error.name === 'AbortError') {
        return /write|writable|stream|close|abort/i.test(error.message)
    }
    return /writable stream closed before it finished writing/i.test(
        error.message
    )
}
