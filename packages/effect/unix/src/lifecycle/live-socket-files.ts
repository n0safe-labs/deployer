import { rmSync } from 'node:fs'

import { Effect } from 'effect'

import { UnixTransportError } from '../unix-transport.errors'

import { removeReadyFile, writeReadyFile } from './ready-file'
import { applySocketPermissions } from './socket-ownership'
import { ensureSocketDirectory } from './socket-path'

import type { SocketFilesShape } from './socket-files'
import type { SocketOwnership } from './socket-ownership'

/**
 * The real socket files: the directory, permissions and ready marker around
 * the bound socket, plus their removal. Every sync failure is reported as a
 * `UnixTransportError` carrying the original message.
 */
export class LiveSocketFiles implements SocketFilesShape {
    ensureDirectory(
        path: string,
        mode: number
    ): Effect.Effect<void, UnixTransportError> {
        return Effect.try({
            try: () => {
                ensureSocketDirectory(path, mode)
            },
            catch: mapToUnixTransportError,
        })
    }

    applyPermissions(
        path: string,
        mode: number,
        owner?: SocketOwnership
    ): Effect.Effect<void, UnixTransportError> {
        return Effect.try({
            try: () => {
                applySocketPermissions(path, { mode, owner })
            },
            catch: mapToUnixTransportError,
        })
    }

    writeReady(
        path: string,
        startedAt: Date
    ): Effect.Effect<void, UnixTransportError> {
        return Effect.try({
            try: () => {
                writeReadyFile(path, startedAt)
            },
            catch: mapToUnixTransportError,
        })
    }

    removeSocket(path: string): Effect.Effect<void, UnixTransportError> {
        return Effect.try({
            try: () => {
                rmSync(path, { force: true })
            },
            catch: mapToUnixTransportError,
        })
    }

    removeReady(path: string): Effect.Effect<void, UnixTransportError> {
        return Effect.try({
            try: () => {
                removeReadyFile(path)
            },
            catch: mapToUnixTransportError,
        })
    }
}

function mapToUnixTransportError(error: unknown): UnixTransportError {
    return error instanceof UnixTransportError
        ? error
        : new UnixTransportError({
              reason: error instanceof Error ? error.message : String(error),
          })
}
