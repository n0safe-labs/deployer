import { lstatSync, rmSync } from 'node:fs'
import { connect } from 'node:net'

/**
 * What a socket path turned out to be, without touching it.
 *
 * `stale` is a file that is still a socket but that no process accepts on;
 * `absent` means there is no entry to remove. Anything the probe cannot
 * classify throws rather than guess, because guessing wrong unlinks a live
 * socket.
 */
export type SocketProbe = 'absent' | 'stale' | 'live'

/**
 * How long a probe waits before it refuses to answer.
 *
 * A listener accepts immediately, so a slow probe means something is wrong
 * (a full accept queue, a stalled volume). Calling that `stale` could unlink
 * a live socket, so the probe fails instead.
 */
export const SOCKET_PROBE_TIMEOUT_MS = 1_000

/**
 * Classifies the entry at `path` without removing it.
 *
 * `ECONNREFUSED` is the only proof of staleness: the file exists, is a
 * socket, and nobody is listening. `ENOENT` means it vanished after the
 * stat. A live probe connects and immediately disconnects; a listener must
 * tolerate that. Every outcome destroys the probe, so no handle outlives the
 * promise and the process can exit as soon as the caller settles.
 */
export async function probeSocket(
    path: string,
    timeoutMs: number = SOCKET_PROBE_TIMEOUT_MS
): Promise<SocketProbe> {
    let isSocket: boolean
    try {
        isSocket = lstatSync(path).isSocket()
    } catch (error) {
        if (errnoCode(error) === 'ENOENT') return 'absent'
        throw error
    }
    if (!isSocket) {
        throw new Error(
            `${path} exists and is not a Unix socket; refusing to remove it`
        )
    }

    return new Promise<SocketProbe>((resolve, reject) => {
        const socket = connect({ path })
        let settled = false

        const settle = (outcome: SocketProbe | Error): void => {
            if (settled) return
            settled = true
            socket.setTimeout(0)
            socket.destroy()
            if (outcome instanceof Error) {
                reject(outcome)
                return
            }
            resolve(outcome)
        }

        socket.once('connect', () => {
            settle('live')
        })

        socket.once('error', (error) => {
            const code = errnoCode(error)
            if (code === 'ENOENT') {
                settle('absent')
                return
            }
            if (code === 'ECONNREFUSED') {
                settle('stale')
                return
            }
            settle(
                new Error(
                    `Could not probe the socket at ${path}: ${error.message}`
                )
            )
        })

        socket.setTimeout(timeoutMs, () => {
            settle(
                new Error(
                    `The socket at ${path} did not accept or refuse a connection within ${String(timeoutMs)}ms; refusing to unlink a socket that may be live`
                )
            )
        })
    })
}

/**
 * Removes a socket nobody listens on, and only that.
 *
 * Node leaves a Unix socket file behind when a server closes or crashes, so
 * a restart finds a dead file and must clear it to bind. A file someone is
 * listening on is a different matter: two agents can share a volume, and
 * unlinking the live one would leave its process serving a name no client
 * can reach. Failing loudly lets the operator find the other agent.
 *
 * Probe and unlink are two syscalls; a bind that happens between them is the
 * one race this cannot close. `force` keeps the benign case — another
 * cleanup removed the file after the probe — from failing the boot.
 */
export async function clearStaleSocket(
    path: string,
    timeoutMs: number = SOCKET_PROBE_TIMEOUT_MS
): Promise<void> {
    const probe = await probeSocket(path, timeoutMs)
    if (probe === 'live') {
        throw new Error(
            `A live process is listening on ${path}; refusing to unlink it`
        )
    }
    if (probe === 'absent') return

    rmSync(path, { force: true })
    try {
        lstatSync(path)
    } catch (error) {
        if (errnoCode(error) === 'ENOENT') return
        throw error
    }
    throw new Error(`Could not remove the stale socket at ${path}`)
}

function errnoCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null || !('code' in error)) {
        return undefined
    }
    return typeof error.code === 'string' ? error.code : undefined
}
