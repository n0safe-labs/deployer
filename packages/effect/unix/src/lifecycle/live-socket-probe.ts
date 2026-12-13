import { Effect } from 'effect'

import { UnixTransportError } from '../unix-transport.errors'

import { clearStaleSocket } from './stale-socket'

import type { SocketProbeShape } from './socket-probe'

/**
 * The real stale-socket probe: removes a socket nobody listens on and
 * refuses a live one, reporting every failure as a `UnixTransportError`.
 */
export class LiveSocketProbe implements SocketProbeShape {
    clearStale(path: string): Effect.Effect<void, UnixTransportError> {
        return Effect.tryPromise({
            try: () => clearStaleSocket(path),
            catch: (e) =>
                e instanceof UnixTransportError
                    ? e
                    : new UnixTransportError({
                          reason: e instanceof Error ? e.message : String(e),
                      }),
        })
    }
}
