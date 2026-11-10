import { Stream } from 'effect'
import {
    getAsyncIteratorObjectSchemasDetails,
    type AnySchema,
} from '@orpc/contract'
import { get } from '@orpc/shared'

import { isContractProcedure } from '@deployer/orpc-utils/types/type-helpers'

import { STREAM_DETAILS_SYMBOL, streamFromAsyncIterable } from './stream'

import type { ClientContext } from '@orpc/client'
import type {
    StandardLinkPlugin,
    StandardLinkOptions,
} from '@orpc/client/standard'

/**
 * Makes every streamed procedure of a contract speak Effect `Stream` at the call site.
 *
 * WHY A PLUGIN RATHER THAN A SECOND CONTRACT
 * The wire format is `eventIterator` either way, so a streamed procedure is already usable from
 * both hosts. What differs is what the CALLER holds: an effect service wants a `Stream`, the browser
 * wants an `Observable`. Doing the conversion in the link keeps one contract and moves the choice to
 * the one place that knows the host.
 *
 * WHAT IT CONVERTS
 * - **Output**: the decoded `AsyncIterable<T>` becomes `Stream<T, E>`, so `yield*`-ing it inside an
 *   Effect keeps interruption and typed failures.
 * - **Input**: a `Stream` becomes an `AsyncIterable` before encoding, because a Stream does not
 *   produce elements until it runs.
 *
 * A non-streaming procedure is a transparent pass-through, so installing this plugin on a whole
 * contract is safe — it only touches procedures that ask for it.
 *
 * `onError` is required by the caller: what a mid-stream transport failure becomes in the error
 * channel is a domain decision. A stream failure also cannot pass through the `.effect()` boundary,
 * because the stream is pulled after the handler returned.
 */
export class StreamLinkPlugin<T extends ClientContext>
    implements StandardLinkPlugin<T>
{
    /** Before the observable plugin, so a service never sees an Observable. */
    public readonly order = -110

    public readonly name = 'effect-stream'

    constructor(
        private readonly appContract: unknown,
        private readonly onError: (error: unknown) => unknown = defaultOnError
    ) {}

    init(options: StandardLinkOptions<T>): StandardLinkOptions<T> {
        const interceptors = options.interceptors ?? []

        interceptors.push(async (interceptorOptions) => {
            const { path, input } = interceptorOptions
            const next = interceptorOptions.next.bind(interceptorOptions)

            const procedure = get(this.appContract, path)
            if (!procedure || !isContractProcedure(procedure)) {
                return next(interceptorOptions)
            }

            const procDef = procedure['~orpc']
            const inputSchema = procDef.inputSchemas?.[0] as
                | { '~standard'?: Record<PropertyKey, unknown> }
                | undefined
            const outputSchema = procDef.outputSchemas?.[0] as
                | { '~standard'?: Record<PropertyKey, unknown> }
                | undefined

            const inputIsStream =
                inputSchema?.['~standard']?.[STREAM_DETAILS_SYMBOL] !== undefined

            // A streamed output is marked either by `streamed()` or by a plain `eventIterator()`
            // contract. Both decode to an AsyncIterable, so both become a Stream here.
            const outputIsStream =
                outputSchema?.['~standard']?.[STREAM_DETAILS_SYMBOL] !==
                    undefined ||
                getAsyncIteratorObjectSchemasDetails(
                    outputSchema
                        ? [outputSchema as unknown as AnySchema]
                        : undefined
                ) !== undefined

            if (!inputIsStream && !outputIsStream) {
                return next(interceptorOptions)
            }

            if (inputIsStream && isStreamLike(input)) {
                interceptorOptions.input = Stream.toAsyncIterable(
                    input as Stream.Stream<unknown>
                )
            }

            const result = await next(interceptorOptions)

            if (outputIsStream && isAsyncIterable(result)) {
                return streamFromAsyncIterable(
                    result as AsyncIterable<unknown>,
                    this.onError
                )
            }

            return result
        })

        return { ...options, interceptors }
    }
}

function defaultOnError(error: unknown): unknown {
    return error instanceof Error
        ? error
        : new Error(`stream failed: ${String(error)}`)
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        Symbol.asyncIterator in value
    )
}

/**
 * A duck-type check for `Stream`.
 *
 * Effect 4's `Stream` is a plain object whose ONLY key is `channel` — there is no `_tag` discriminant,
 * unlike most Effect types. Verified against `Stream.make(1, 2)`: `Object.keys` is `['channel']`.
 * Requiring `_tag` here silently made every Stream look like a non-Stream.
 */
function isStreamLike(value: unknown): value is Stream.Stream<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'channel' in value &&
        !('subscribe' in value) &&
        !(Symbol.asyncIterator in value)
    )
}
