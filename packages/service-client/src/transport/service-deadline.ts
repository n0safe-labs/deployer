import { ServiceTimeout } from '../errors'

import type { ClientContext, ClientLink, ClientOptions } from '@orpc/client'

export type ServiceDeadlineOptions = {
    readonly service: string
    readonly origin: string
    readonly timeoutMs: number
    /**
     * Whether the procedure at `path` answers with a stream.
     *
     * ── WHY A STREAM HAS NO DEADLINE ───────────────────────────────────────────
     * `timeoutMs` bounds one REQUEST. A streamed procedure answers its request with an
     * `AsyncIterable` and then lives for as long as the subscriber keeps reading, so the
     * same 15 s could otherwise cut a healthy log or metrics stream while it is idle. The
     * caller's own abort is the stream's deadline; it stays attached until the stream
     * ends, and aborting it closes the upstream read.
     *
     * Absent (or `false`), every call keeps the bounded deadline.
     */
    readonly isStream?: (path: readonly string[]) => boolean
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> =>
    typeof value === 'object' && value !== null && Symbol.asyncIterator in value

/** The caller's reason when it is an Error, otherwise a stable abort failure. */
function abortReason(signal: AbortSignal): Error {
    const reason = signal.reason as unknown
    return reason instanceof Error
        ? reason
        : new Error('the caller aborted the call')
}

/**
 * A link whose every UNARY call gives up after `timeoutMs`, and whose streamed calls live as
 * long as their subscriber.
 *
 * ── WHY THE MESH PATH NEEDS THIS TOO ────────────────────────────────────────
 * Over the mesh the call is not `fetch`, so the direct transport's deadline never applies: a replica that accepts the
 * websocket and then stops answering held the caller forever. A deadline is safe on ANY unary method (it aborts, it does
 * not replay), which is why it is applied here and RETRIES are not: a link has no HTTP method, so replaying a call it
 * cannot prove idempotent is exactly the unsafe retry the direct transport refuses.
 *
 * The caller's own signal still wins: aborting it aborts the call, and only the timer produces a `ServiceTimeout`.
 * For a streamed call the forwarding listener is kept until the stream ends, because the call resolves as soon as the
 * stream is announced — removing it there is what silently detached cancellation from the socket.
 */
export const withServiceDeadline = <C extends ClientContext>(
    link: ClientLink<C>,
    options: ServiceDeadlineOptions
): ClientLink<C> => ({
    call: (path, input, callOptions) => {
        const controller = new AbortController()
        const caller = (callOptions as ClientOptions<C> | undefined)?.signal
        const forwardAbort = (): void => {
            controller.abort(caller?.reason)
        }

        const streamed = options.isStream?.(path) === true
        let timedOut = false
        // No timer for a stream: its lifetime belongs to the subscriber, not to one request.
        const timer = streamed
            ? undefined
            : setTimeout(() => {
                  timedOut = true
                  controller.abort()
              }, options.timeoutMs)
        let settleAbort: (() => void) | undefined

        const cleanup = (): void => {
            if (timer !== undefined) clearTimeout(timer)
            if (settleAbort !== undefined) {
                controller.signal.removeEventListener('abort', settleAbort)
            }
            caller?.removeEventListener('abort', forwardAbort)
        }

        if (caller?.aborted === true) forwardAbort()
        else caller?.addEventListener('abort', forwardAbort, { once: true })

        const call = Promise.resolve().then(() =>
            link.call(path, input, {
                ...callOptions,
                signal: controller.signal,
            })
        )
        // The race may settle on the deadline first; the aborted call's rejection must not become unhandled.
        void call.catch(() => undefined)

        const deadline = new Promise<never>((_resolve, reject) => {
            settleAbort = (): void => {
                if (timedOut) {
                    reject(
                        new ServiceTimeout({
                            service: options.service,
                            origin: options.origin,
                            timeoutMs: options.timeoutMs,
                        })
                    )
                    return
                }
                reject(abortReason(controller.signal))
            }
            // The caller may already have aborted before this listener existed; `AbortSignal` fires
            // synchronously, so only the aborted flag can tell us.
            if (controller.signal.aborted) settleAbort()
            else
                controller.signal.addEventListener('abort', settleAbort, {
                    once: true,
                })
        })
        // A stream that resolves normally leaves this pending; the rejection still must not surface.
        void deadline.catch(() => undefined)

        if (streamed) {
            // ── KEEP THE ABORT LISTENER ─────────────────────────────────────────
            // The caller's signal stays wired to `controller` until the iterator
            // completes or is returned, so a disconnect reaches the upstream read
            // instead of merely dropping the result.
            return Promise.race([call, deadline]).then(
                (result) => {
                    if (!isAsyncIterable(result)) {
                        cleanup()
                        return result
                    }
                    return relayStream(result, controller, cleanup)
                },
                (error: unknown) => {
                    cleanup()
                    throw error
                }
            )
        }

        return Promise.race([call, deadline]).finally(cleanup)
    },
})

/**
 * Forward a stream's elements unchanged while owning the abort listener.
 *
 * The wrapper is what lets `withServiceDeadline` know when a stream is over: a consumer
 * that stops early (`return()`) or a transport that fails both run the `finally`, which
 * removes the listener and aborts the upstream controller. Normal completion leaves the
 * upstream stream alone because it has already ended.
 */
async function* relayStream<A>(
    source: AsyncIterable<A>,
    controller: AbortController,
    cleanup: () => void
): AsyncGenerator<A> {
    let completed = false
    try {
        yield* source
        completed = true
    } finally {
        if (!completed) controller.abort()
        cleanup()
    }
}
