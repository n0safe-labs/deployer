import { Context, Layer, type Effect } from 'effect'

import { LiveSocketProbe } from './live-socket-probe'

import type { UnixTransportError } from '../unix-transport.errors'

/** What yielding the `SocketProbe` tag hands a caller. */
export type SocketProbeShape = {
    readonly clearStale: (
        path: string
    ) => Effect.Effect<void, UnixTransportError>
}

/**
 * The stale-socket probe port.
 *
 * `live` is the real probe over `clearStaleSocket`; the lifecycle owns the
 * policy of when a stale socket may be cleared.
 */
export class SocketProbe extends Context.Service<
    SocketProbe,
    SocketProbeShape
>()('unix/SocketProbe') {
    static readonly live = LiveSocketProbe

    static readonly layer: Layer.Layer<SocketProbe> = Layer.succeed(
        SocketProbe,
        SocketProbe.of(new LiveSocketProbe())
    )
}
