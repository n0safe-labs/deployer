import { rmSync, writeFileSync } from 'node:fs'

/**
 * The contents of `<socket>.ready`, the marker a probe can watch.
 *
 * `pid` and `startedAt` let a watcher tell the current process from a file a
 * previous one left behind; `socket` proves which path was bound when a
 * directory holds more than one socket. The shape carries no secret, which
 * is why it can be world-readable.
 */
export type UnixReadyFile = {
    readonly pid: number
    /** ISO-8601, so a probe can compare it without parsing a locale format. */
    readonly startedAt: string
    readonly socket: string
}

/**
 * The ready marker for a socket, as a sibling path.
 *
 * A fixed suffix in the socket's own directory means a probe knows where to
 * look without configuration, and cleanup is one `rm` on each path.
 */
export function readyFilePath(socketPath: string): string {
    return `${socketPath}.ready`
}

/**
 * Publishes the marker after bind, chown and chmod.
 *
 * It must be the last lifecycle step: a watcher treats the file as proof the
 * socket is servable, so writing it earlier would advertise a socket that is
 * not yet accepting. The contents are returned so the service can expose
 * exactly what it wrote. `0o644` is enough because the marker has no secret
 * and probes may run without the socket's group.
 */
export function writeReadyFile(
    socketPath: string,
    startedAt: Date
): UnixReadyFile {
    const contents: UnixReadyFile = {
        pid: process.pid,
        startedAt: startedAt.toISOString(),
        socket: socketPath,
    }
    writeFileSync(readyFilePath(socketPath), JSON.stringify(contents), {
        encoding: 'utf8',
        mode: 0o644,
    })
    return contents
}

/**
 * Removes the marker; a missing file is success.
 *
 * Shutdown can arrive twice (the host's signal handler and Nest's destroy
 * hook), so cleanup has to be idempotent rather than throw on the second
 * pass.
 */
export function removeReadyFile(socketPath: string): void {
    rmSync(readyFilePath(socketPath), { force: true })
}
