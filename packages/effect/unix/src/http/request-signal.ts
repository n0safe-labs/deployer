import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * An `AbortSignal` that fires when the caller goes away.
 *
 * One controller per request; `aborted` and `error` on the request and `close`
 * on the response all abort it. `AbortController` is idempotent, so a request
 * that errors and then closes aborts once, and each listener is registered
 * with `once` so none outlives its event.
 *
 * The signal is for cooperative work only: the auth provider and the oRPC
 * `context` receive it so they can stop early, but the transport does not race
 * the handler against it.
 */
export function requestSignal(
    request: IncomingMessage,
    response: ServerResponse
): AbortSignal {
    const controller = new AbortController()
    const abort = (): void => {
        controller.abort()
    }

    request.once('aborted', abort)
    request.once('error', abort)
    response.once('close', abort)

    return controller.signal
}
