import { toAsyncIteratorFromObservable, type Observable } from './contract'
import { contractPlugin, type ContractTransform } from './contract-plugin'
import { reconstructObservableFromEventIterator } from './event-iterator'
import { isStreamProcedure } from './stream-plugin'

import type { LinkPluginShape } from './link-plugins'

/**
 * The `contractPlugin` transform that turns a streamed procedure's `AsyncIterable` into
 * an RxJS `Observable`.
 *
 * This is the browser-facing counterpart of `streamLinkPlugin`: the BFF reaches its
 * services over a bare `ClientLink` (the mesh), where there is no `StandardLink` for
 * `ObservableLinkPlugin` to install into. Both use the same `eventIterator` wire and the
 * same `reconstructObservableFromEventIterator` conversion, so a streamed procedure has
 * one caller shape on every transport.
 *
 * A plain procedure passes through unchanged, so installing the plugin on a whole
 * contract is safe.
 */
export function observableTransform(): ContractTransform {
    return {
        name: 'observable',
        matches: isStreamProcedure,
        // An Observable does not produce elements until it is subscribed, so it must
        // become an AsyncIterable before the wire sees it.
        input: (input) =>
            isObservableLike(input)
                ? toAsyncIteratorFromObservable(input)
                : input,
        // The decoded stream is an AsyncIterable; the browser wants an Observable.
        output: (output) =>
            isAsyncIterable(output)
                ? reconstructObservableFromEventIterator(output)
                : output,
    }
}

/** `contractPlugin` bound to the observable transform: what the BFF installs on its mesh link. */
export function observableLinkPlugin(contract: unknown): LinkPluginShape {
    return contractPlugin(contract, observableTransform())
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        Symbol.asyncIterator in value
    )
}

/** Duck-typed, the same way `ObservableLinkPlugin` recognises an RxJS input. */
function isObservableLike(value: unknown): value is Observable<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'subscribe' in value &&
        typeof (value as { subscribe?: unknown }).subscribe === 'function'
    )
}
