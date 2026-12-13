import { Context, Layer, type Effect } from 'effect'

import { LiveUnixContextBuilder } from './live-unix-context-builder'

import type { UnixContext, UnixRequest } from '../unix-transport.options'

/** What yielding the `UnixContextBuilder` tag hands a caller. */
export type UnixContextBuilderShape = {
    readonly build: (request: UnixRequest) => Effect.Effect<UnixContext>
}

/**
 * The context builder port.
 *
 * `live` is the default implementation above; a host that needs real
 * services in the context provides its own implementation via a `Layer`.
 */
export class UnixContextBuilder extends Context.Service<
    UnixContextBuilder,
    UnixContextBuilderShape
>()('unix/ContextBuilder') {
    static readonly live = LiveUnixContextBuilder

    static readonly layer: Layer.Layer<UnixContextBuilder> = Layer.succeed(
        UnixContextBuilder,
        UnixContextBuilder.of(new LiveUnixContextBuilder())
    )
}
