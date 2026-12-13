import { Context, Duration, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { AiHttpRequest } from './ai.provider'

/**
 * The one place the module performs network I/O.
 *
 * ── WHY A PORT AND NOT A DIRECT `fetch` ───────────────────────────────────
 * The service's refusal paths must be provable WITHOUT a network: a spec that
 * asserts "no provider call happened" injects a transport that would fail if it
 * were called. The port also keeps the timeout in one place and passes the
 * fiber's AbortSignal to `fetch`, so a cancelled request stops instead of
 * leaking a socket.
 *
 * ── WHY THE BODY IS READ HERE ─────────────────────────────────────────────
 * A response body can be large and is only needed by the parser. Reading it in
 * the transport means the parser receives a string and can stay pure.
 *
 * ── WHY A TIMEOUT IS A DISTINCT FAILURE ───────────────────────────────────
 * "The provider was slow" and "the provider rejected the call" want different
 * sentences on the screen. `timeout` interrupts the fetch (through the signal)
 * and is reported separately from a network error.
 */

export type AiTransportFailure = 'network' | 'timeout'

export type AiHttpResponse = {
    readonly status: number
    readonly bodyText: string
}

export type AiTransportShape = {
    readonly post: (
        request: AiHttpRequest
    ) => Effect.Effect<AiHttpResponse, AiTransportFailure>
}

class AiTransportImpl implements AiTransportShape {
    post(request: AiHttpRequest): ReturnType<AiTransportShape['post']> {
        return fromAbortable(
            async (signal) => {
                const response = await fetch(request.url, {
                    method: 'POST',
                    headers: request.headers,
                    body: request.body,
                    signal,
                })
                return {
                    status: response.status,
                    bodyText: await response.text(),
                }
            },
            () => 'network' as const
        ).pipe(
            // Effect 4 has no `timeoutFail`; `timeoutOrElse` interrupts the source
            // (and therefore aborts the fetch) and runs the failing branch.
            Effect.timeoutOrElse({
                duration: Duration.millis(request.timeoutMs),
                orElse: () => Effect.fail('timeout' as const),
            })
        )
    }
}

export class AiTransport extends Context.Service<
    AiTransport,
    AiTransportShape
>()('bff/AiTransport') {
    static readonly live = AiTransportImpl
}
