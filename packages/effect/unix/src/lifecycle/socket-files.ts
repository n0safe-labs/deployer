import { Context, Layer, type Effect } from 'effect'

import { LiveSocketFiles } from './live-socket-files'

import type { UnixTransportError } from '../unix-transport.errors'
import type { SocketOwnership } from './socket-ownership'

/** What yielding the `SocketFiles` tag hands a caller. */
export type SocketFilesShape = {
    readonly ensureDirectory: (
        path: string,
        mode: number
    ) => Effect.Effect<void, UnixTransportError>
    readonly applyPermissions: (
        path: string,
        mode: number,
        owner?: SocketOwnership
    ) => Effect.Effect<void, UnixTransportError>
    readonly writeReady: (
        path: string,
        startedAt: Date
    ) => Effect.Effect<void, UnixTransportError>
    readonly removeSocket: (
        path: string
    ) => Effect.Effect<void, UnixTransportError>
    readonly removeReady: (
        path: string
    ) => Effect.Effect<void, UnixTransportError>
}

/**
 * The socket-file lifecycle port.
 *
 * `live` is the real filesystem implementation; the transport owns when
 * each step runs, this port owns only how the files are touched.
 */
export class SocketFiles extends Context.Service<
    SocketFiles,
    SocketFilesShape
>()('unix/SocketFiles') {
    static readonly live = LiveSocketFiles

    static readonly layer: Layer.Layer<SocketFiles> = Layer.succeed(
        SocketFiles,
        SocketFiles.of(new LiveSocketFiles())
    )
}
