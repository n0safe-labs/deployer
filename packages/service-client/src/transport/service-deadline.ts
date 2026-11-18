import { ServiceTimeout } from '../errors'

import type { ClientContext, ClientLink, ClientOptions } from '@orpc/client'

export type ServiceDeadlineOptions = {
    readonly service: string
    readonly origin: string
    readonly timeoutMs: number
}

/**
 * A link whose every call gives up after `timeoutMs`.
 *
 * ── WHY THE MESH PATH NEEDS THIS TOO ────────────────────────────────────────
 * Over the mesh the call is not `fetch`, so the direct transport's deadline never applies: a replica that accepts the
 * websocket and then stops answering held the caller forever. A deadline is safe on ANY method (it aborts, it does not
 * replay), which is why it is applied here and RETRIES are not: a link has no HTTP method, so replaying a call it cannot
 * prove idempotent is exactly the unsafe retry the direct transport refuses.
 *
 * The caller's own signal still wins: aborting it aborts the call, and only the timer produces a `ServiceTimeout`.
 */
export const withServiceDeadline = <C extends ClientContext>(
    link: ClientLink<C>,
    options: ServiceDeadlineOptions
): ClientLink<C> => ({
    call: (path, input, callOptions) => {
        const controller = new AbortController()
        const caller = (callOptions as ClientOptions<C> | undefined)?.signal
        const forwardAbort = (): void => controller.abort(caller?.reason)
        if (caller?.aborted === true) forwardAbort()
        else caller?.addEventListener('abort', forwardAbort, { once: true })

        let timedOut = false
        const timer = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, options.timeoutMs)

        const call = Promise.resolve().then(() =>
            link.call(path, input, {
                ...(callOptions ?? ({} as ClientOptions<C>)),
                signal: controller.signal,
            })
        )
        // The race may settle on the deadline first; the aborted call's rejection must not become unhandled.
        void call.catch(() => undefined)

        const deadline = new Promise<never>((_resolve, reject) => {
            const settle = (): void => {
                if (timedOut) {
                    reject(new ServiceTimeout(options))
                    return
                }
                const reason = controller.signal.reason as unknown
                reject(
                    reason instanceof Error
                        ? reason
                        : new Error('the caller aborted the call')
                )
            }
            // The caller may already have aborted before this listener existed; `AbortSignal` fires
            // synchronously, so only the aborted flag can tell us.
            if (controller.signal.aborted) settle()
            else
                controller.signal.addEventListener('abort', settle, {
                    once: true,
                })
        })

        return Promise.race([call, deadline]).finally(() => {
            clearTimeout(timer)
            caller?.removeEventListener('abort', forwardAbort)
        })
    },
})
