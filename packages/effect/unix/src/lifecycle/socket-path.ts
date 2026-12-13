import { mkdirSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'

/**
 * The longest socket path this package accepts, in UTF-8 bytes.
 *
 * `sun_path` is 104 bytes on macOS and 108 on Linux, both including the
 * trailing NUL. 100 is the budget that binds on either platform and still
 * leaves room for the terminator. A longer path fails inside `listen` as a
 * bare `ENAMETOOLONG`, which is hard to trace back to configuration; this
 * constant turns that into a message that names the path and the limit.
 */
export const MAX_SOCKET_PATH_BYTES = 100

/**
 * Rejects a path that cannot name a bindable Unix socket.
 *
 * Runs before any filesystem work, so a misconfigured path fails at boot
 * instead of after the socket directory was created — or after a stale
 * socket was already removed. Each check is a condition the kernel would
 * otherwise report late and generically (`ENAMETOOLONG`, `EISDIR`) or, for a
 * relative path, resolve against the process working directory.
 */
export function assertSocketPath(path: string): void {
    if (process.platform === 'win32') {
        throw new Error(`Unix sockets are not supported on Windows: ${path}`)
    }
    if (path.length === 0) {
        throw new Error('The socket path is empty')
    }
    if (!isAbsolute(path)) {
        throw new Error(`The socket path must be absolute: ${path}`)
    }
    if (path.includes('\0')) {
        throw new Error(
            `The socket path must not contain a NUL byte: ${JSON.stringify(path)}`
        )
    }
    const bytes = Buffer.byteLength(path, 'utf8')
    if (bytes > MAX_SOCKET_PATH_BYTES) {
        throw new Error(
            `The socket path is ${String(bytes)} bytes; a Unix socket path must be at most ${String(MAX_SOCKET_PATH_BYTES)} bytes (${path})`
        )
    }
    if (path.endsWith('/')) {
        throw new Error(
            `The socket path must name a socket file, not a directory: ${path}`
        )
    }
}

/**
 * Creates the socket's parent directory when it is missing.
 *
 * `recursive: true` means an existing directory keeps its mode; `mode` only
 * applies to directories we create, which is deliberate — the transport must
 * not silently chmod a directory another process owns.
 *
 * The wrapper names the socket path because Node's `mkdir` error names only
 * the directory; the caller needs to know which socket failed to bind. The
 * original message stays in the text and as `cause`.
 */
export function ensureSocketDirectory(path: string, mode: number): void {
    try {
        mkdirSync(dirname(path), { recursive: true, mode })
    } catch (error) {
        const code = errnoCode(error)
        if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EEXIST') {
            throw new Error(
                `Could not prepare the socket directory for ${path}: ${errorMessage(error)}`,
                { cause: error }
            )
        }
        throw error
    }
}

function errnoCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null || !('code' in error)) {
        return undefined
    }
    return typeof error.code === 'string' ? error.code : undefined
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
