import { getAsyncIteratorObjectSchemasDetails } from '@orpc/contract'
import { Stream } from 'effect'

import { contractPlugin, type ContractTransform } from './contract-plugin'
import { STREAM_DETAILS_SYMBOL, streamFromAsyncIterable } from './stream'

import type { AnySchema } from '@orpc/contract'

/**
 * The `contractPlugin` transform that turns a streamed procedure's `AsyncIterable` into a `Stream`.
 *
 * This is the service-to-service half of the split described in `stream.ts`: a mesh link has no
 * `StandardLink` to install `StreamLinkPlugin` into, so the same decision is expressed as a transform
 * over the contract instead.
 *
 * A procedure counts as streamed when EITHER
 * - its output schema came from `streamed()` (marked with `STREAM_DETAILS_SYMBOL`), or
 * - its output schema carries oRPC's own async-iterator details (`eventIterator`, or the builder's
 *   `.streamed()`), which decodes to an `AsyncIterable` too.
 *
 * The second case is why this works before any contract is migrated: a plain `.streamed()` procedure
 * already decodes to an `AsyncIterable`, so the caller can hold a `Stream` without waiting for a
 * contract change.
 */
export function streamTransform(
    onError: (error: unknown) => unknown = defaultOnError
): ContractTransform {
    return {
        name: 'effect-stream',
        matches: isStreamProcedure,
        output: (output) =>
            isAsyncIterable(output)
                ? streamFromAsyncIterable(output, onError)
                : output,
        // A Stream does not produce elements until it runs, so it must become an AsyncIterable
        // before the wire sees it.
        input: (input) =>
            isStreamLike(input) ? Stream.toAsyncIterable(input) : input,
    }
}

/** `contractPlugin` bound to the stream transform: what a service client installs. */
export function streamLinkPlugin(
    contract: unknown,
    onError?: (error: unknown) => unknown
) {
    return contractPlugin(contract, streamTransform(onError))
}

/** Whether a contract procedure's OUTPUT decodes to an `AsyncIterable`. */
export function isStreamedProcedure(procedure: unknown): boolean {
    if (typeof procedure !== 'object' || procedure === null) return false
    if (!('~orpc' in procedure)) return false

    const def = (
        procedure as { '~orpc': { outputSchemas?: readonly unknown[] } }
    )['~orpc']
    const outputSchema = def.outputSchemas?.[0]
    if (outputSchema === undefined) return false

    const standard = (
        outputSchema as { '~standard'?: Record<PropertyKey, unknown> }
    )['~standard']
    if (standard?.[STREAM_DETAILS_SYMBOL] !== undefined) return true

    return hasEventIterator(outputSchema)
}

/**
 * Whether a procedure streams in EITHER direction.
 *
 * The link transforms have to see an input stream too: a `streamed()` input is an
 * `AsyncIterable` on the wire but a `Stream` at the caller, and the conversion belongs
 * in the same plugin that converts the output. `isStreamedProcedure` stays output-only
 * because that is what "the caller receives a stream" means at the call site.
 */
export function isStreamProcedure(procedure: unknown): boolean {
    if (isStreamedProcedure(procedure)) return true
    if (typeof procedure !== 'object' || procedure === null) return false
    if (!('~orpc' in procedure)) return false

    const def = (
        procedure as { '~orpc': { inputSchemas?: readonly unknown[] } }
    )['~orpc']
    return hasEventIterator(def.inputSchemas?.[0])
}

function hasEventIterator(schema: unknown): boolean {
    return (
        schema !== undefined &&
        getAsyncIteratorObjectSchemasDetails([
            schema as unknown as AnySchema,
        ]) !== undefined
    )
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

function defaultOnError(error: unknown): unknown {
    return error instanceof Error
        ? error
        : new Error(`stream failed: ${String(error)}`)
}
