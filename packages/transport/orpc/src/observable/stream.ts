import { Stream } from 'effect'
import { eventIterator } from '@orpc/contract'

import type { Schema } from '@orpc/contract'

/**
 * Stream-first streaming contracts, for SERVICE-TO-SERVICE calls.
 *
 * WHY TWO HELPERS INSTEAD OF ONE
 * The same procedure is consumed by two different hosts:
 *
 * - another Effect service, which wants `Stream<A, E, R>` so it keeps interruption, backpressure and
 *   typed failures — that is `streamed()`;
 * - the browser, which wants an RxJS `Observable` and must not be handed an Effect runtime — that is
 *   `observable()` (see `./contract.ts`).
 *
 * Both produce the SAME wire schema (`eventIterator`), so a contract can be consumed by either side
 * and the conversion happens under the hood at the link. That is what makes the split a matter of
 * which PLUGIN the client installs, not of having two different contracts to keep in sync.
 *
 * The marker symbol is what the link plugins switch on; without it a plugin cannot tell a streaming
 * procedure from a plain one.
 */
export const STREAM_DETAILS_SYMBOL = Symbol('ORPC_STREAM_DETAILS')

export type StreamSchemaDetails<TChunk> = {
    readonly in: Schema<TChunk, TChunk>
    readonly out?: Schema<unknown, unknown>
}

/**
 * A streaming contract whose payload is an Effect `Stream`.
 *
 * `E` is kept `unknown` at the wire boundary on purpose: a failure that happens mid-stream arrives
 * after the handler returned, so it cannot be mapped by the `.effect()` error boundary. Callers must
 * decide per endpoint whether to `Stream.catchAll` into a terminal event or let it surface as a
 * transport error.
 */
export function streamed<TChunk>(
    yields: Schema<TChunk, TChunk>,
    returns?: Schema<unknown, unknown>
): Schema<Stream.Stream<TChunk>, Stream.Stream<TChunk>> {
    const base = eventIterator(yields, returns)
    const standard = (
        base as unknown as { '~standard': Record<PropertyKey, unknown> }
    )['~standard'] as {
        validate: (value: unknown) => unknown
        [key: PropertyKey]: unknown
    }

    const details: StreamSchemaDetails<TChunk> = {
        in: yields,
        ...(returns === undefined ? {} : { out: returns }),
    }
    standard[STREAM_DETAILS_SYMBOL] = details

    const baseValidate = standard.validate
    standard.validate = (value: unknown) => {
        // A Stream is not iterable until it runs, so convert before handing it to the
        // event-iterator validator.
        if (isStreamLike(value)) {
            return baseValidate(Stream.toAsyncIterable(value))
        }
        return baseValidate(value)
    }

    return base as unknown as Schema<
        Stream.Stream<TChunk>,
        Stream.Stream<TChunk>
    >
}

/** Whether a schema was produced by `streamed()`. */
export function getStreamSchemaDetails(
    schema: unknown
): StreamSchemaDetails<unknown> | undefined {
    if (typeof schema !== 'object' || schema === null) return undefined
    if (!('~standard' in schema)) return undefined

    const standard = (schema as { '~standard'?: Record<PropertyKey, unknown> })[
        '~standard'
    ]
    if (standard === undefined || typeof standard !== 'object') return undefined

    const details = standard[STREAM_DETAILS_SYMBOL]
    if (details === undefined || typeof details !== 'object') return undefined

    return details as StreamSchemaDetails<unknown>
}

/**
 * A duck-type check for `Stream`.
 *
 * `Stream` is a plain data structure in Effect 4, but it does not advertise a stable discriminant we
 * can rely on across versions, so we check the shape the conversion actually needs.
 */
function isStreamLike(value: unknown): value is Stream.Stream<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as { readonly _tag?: unknown })._tag !== undefined &&
        'channel' in value
    )
}

/**
 * `AsyncIterable` → `Stream`, for a service consuming another service's streamed procedure.
 *
 * The `onError` mapper is required rather than defaulted: what a mid-stream transport failure
 * becomes in the caller's error channel is a domain decision, not something this package should
 * guess.
 */
export function streamFromAsyncIterable<A, E>(
    iterable: AsyncIterable<A>,
    onError: (error: unknown) => E
): Stream.Stream<A, E> {
    return Stream.fromAsyncIterable(iterable, onError)
}

/**
 * `Observable` → `Stream`, for a service that must consume a browser-facing source.
 *
 * Bridges through `AsyncIterable` because that is the representation both sides already agree on;
 * no second conversion path is introduced.
 */
export function streamFromObservable<A, E>(
    source: AsyncIterable<A>,
    onError: (error: unknown) => E
): Stream.Stream<A, E> {
    return streamFromAsyncIterable(source, onError)
}
