import { Context, Effect } from 'effect'

import type { ReleaseGateHttpMethod } from '@deployer/runtime-contracts/modules/deployment/release-gate'
import type { HttpProbeObservation } from '../release-gate.rules'

export type SmokeHttpRequest = {
    readonly url: string
    readonly method: ReleaseGateHttpMethod
    readonly headers: Readonly<Record<string, string>>
    readonly body: string | null
    readonly timeoutMs: number
}

export type SmokeHttpTransportShape = {
    readonly request: (
        input: SmokeHttpRequest
    ) => Effect.Effect<HttpProbeObservation>
}

const MAX_RESPONSE_BODY_CHARS = 65_536

/**
 * Live HTTP probe: real `fetch` with a bounded timeout and bounded response
 * read. Transport failures/timeouts are data (a failed check), never a thrown
 * exception masquerading as a pass.
 */
export class SmokeHttpTransport extends Context.Service<
    SmokeHttpTransport,
    SmokeHttpTransportShape
>()('runtime/SmokeHttpTransport') {
    static readonly live = class SmokeHttpTransportImpl implements SmokeHttpTransportShape {
        constructor(
            private readonly fetchImpl?: typeof fetch | undefined
        ) {}

        request(
            input: SmokeHttpRequest
        ): ReturnType<SmokeHttpTransportShape['request']> {
            return Effect.promise(async () => {
                const fetchFn = this.fetchImpl ?? globalThis.fetch
                if (typeof fetchFn !== 'function') {
                    return {
                        status: null,
                        body: '',
                        timedOut: false,
                        error: 'fetch is unavailable in this runtime',
                    }
                }
                const controller = new AbortController()
                const timeoutState = { timedOut: false }
                let timer: ReturnType<typeof setTimeout> | undefined
                const timeout = new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => {
                        timeoutState.timedOut = true
                        controller.abort()
                        reject(
                            new Error(
                                `Timed out after ${String(input.timeoutMs)}ms`
                            )
                        )
                    }, input.timeoutMs)
                })
                try {
                    const response = await Promise.race([
                        fetchFn(input.url, {
                            method: input.method,
                            headers: { ...input.headers },
                            ...(input.body === null
                                ? {}
                                : { body: input.body }),
                            redirect: 'follow',
                            signal: controller.signal,
                        }),
                        timeout,
                    ])
                    const text = await response.text()
                    return {
                        status: response.status,
                        body: text.slice(0, MAX_RESPONSE_BODY_CHARS),
                        timedOut: false,
                        error: null,
                    }
                } catch (error) {
                    const message =
                        error instanceof Error ? error.message : String(error)
                    return {
                        status: null,
                        body: '',
                        timedOut: timeoutState.timedOut,
                        error: timeoutState.timedOut
                            ? `Timed out after ${String(input.timeoutMs)}ms`
                            : message,
                    }
                } finally {
                    if (timer !== undefined) clearTimeout(timer)
                }
            })
        }
    }
}
