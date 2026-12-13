import { chmodSync, chownSync } from 'node:fs'

/**
 * The owner applied to the socket after bind.
 *
 * Only needed when the process runs as root and the clients are not; a
 * regular process already owns its socket.
 */
export type SocketOwnership = {
    readonly uid: number
    readonly gid: number
}

/**
 * The permissions applied after bind.
 *
 * There is no default here on purpose: the transport resolves `0o660` from
 * its package options, so the policy lives in one place instead of being
 * duplicated (and drifting) in each primitive.
 */
export type SocketPermissionOptions = {
    readonly mode: number
    readonly owner?: SocketOwnership
}

/**
 * Sets the socket owner and mode, in that order.
 *
 * Chown failure is fatal. An agent that starts as root and cannot hand the
 * socket to the target uid/gid would leave it `root:root`; clients in the
 * intended group would then get `EACCES` on connect, long after boot, with
 * nothing pointing at the real cause.
 *
 * Mode is last because some systems clear permission bits on chown, and the
 * configured mode must be the final one. No `process.umask()` adjustment:
 * the caller asked for this mode, so `chmod` states it directly.
 */
export function applySocketPermissions(
    path: string,
    options: SocketPermissionOptions
): void {
    const { mode, owner } = options
    if (owner) {
        try {
            chownSync(path, owner.uid, owner.gid)
        } catch (error) {
            throw new Error(
                `Could not set the owner of ${path} to ${String(owner.uid)}:${String(owner.gid)}: ${errorMessage(error)}`,
                { cause: error }
            )
        }
    }
    try {
        chmodSync(path, mode)
    } catch (error) {
        throw new Error(
            `Could not set the mode of ${path} to 0${mode.toString(8)}: ${errorMessage(error)}`,
            { cause: error }
        )
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
