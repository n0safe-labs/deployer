import { RPCHandler } from '@orpc/server/websocket'
import { WebSocketServer, type RawData } from 'ws'

import type { Context, Router } from '@orpc/server'
import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'

export type MeshWebSocketOptions<T extends Context> = {
    /** The http server the service already runs: the websocket shares its port. */
    readonly server: Server
    /** The upgrade path, e.g. `/mesh/ws`. Any other path is left to whoever else listens for upgrades. */
    readonly path: string
    readonly router: Router<T>
    /**
     * `true` when what the peer presented proves it is part of the mesh. May ask someone else (a service asks its local
     * agent, which holds the credential), so it can be async. A verifier that throws refuses the peer.
     */
    readonly verify: (
        credential: string | undefined
    ) => boolean | Promise<boolean>
    /**
     * The oRPC context of one call. Read per call, not per connection: a connection lives for hours, the context (the
     * Effect runtime's services) must be the one of the moment, and the headers of the call are the caller's own.
     */
    readonly context: (
        upgrade: IncomingMessage,
        call: MeshCall
    ) => T | Promise<T>
    /** How often a silent connection is pinged. A peer that misses one round is dropped. */
    readonly keepAliveMs?: number
    /**
     * Bytes carried by the socket, both directions: the agent's lease policy is fed from here rather than by parsing
     * payloads. Measured on this server's side only, which is what "how hard is this agent working" means.
     */
    readonly onBytes?: (bytes: number) => void
    /**
     * Connections one peer at a time: a peer that opens a thousand costs one refused upgrade each, never a socket. The
     * default is far above a swarm's size and far below a file-descriptor limit.
     */
    readonly maxConnections?: number
}

/** 1 MiB: the largest legitimate frame is a relayed payload, and a peer must not make this process buffer more. */
export const MAX_FRAME_BYTES = 1_048_576
const DEFAULT_MAX_CONNECTIONS = 512

/** What one call carries: the headers its caller attached, which is where the caller's credentials travel. */
export type MeshCall = {
    readonly headers: Readonly<Record<string, string | string[] | undefined>>
}

/** The bytes oRPC's message decoder accepts: `ws` hands them over as `Buffer`, `ArrayBuffer` or a fragment list. */
type MeshFrame<T extends Context> = Parameters<RPCHandler<T>['message']>[1]

export type MeshWebSocket = {
    readonly close: () => Promise<void>
    /** Connections currently open. */
    readonly size: () => number
    /** Calls and streams the peers have open on this gateway right now. */
    readonly inFlight: () => number
    /**
     * Stop accepting upgrades and wait for the calls and streams already open to finish.
     *
     * Resolves `true` when they all finished, `false` when `deadlineMs` passed first. New calls are refused from the
     * moment this returns (and from the moment it is called): a peer retries elsewhere instead of starting work this
     * process is about to lose.
     */
    readonly drain: (deadlineMs: number) => Promise<boolean>
}

const CREDENTIAL_HEADER = 'authorization'
const BEARER = /^Bearer\s+(.+)$/i

/**
 * The credential a peer presented on the upgrade.
 *
 * `Authorization: Bearer <credential>` and nothing else: a query parameter lands in access logs, proxies and error
 * reports, and a credential recorded there cannot be un-recorded. A URL that still carries `?credential=` is not read.
 */
function credentialOf(request: IncomingMessage): string | undefined {
    const presented: unknown = request.headers[CREDENTIAL_HEADER]
    const value =
        typeof presented === 'string'
            ? presented
            : Array.isArray(presented) && typeof presented[0] === 'string'
              ? presented[0]
              : undefined
    if (value === undefined) return undefined
    return BEARER.exec(value.trim())?.[1]
}

/** Size of a frame as it arrives or leaves, whatever buffer type `ws` hands over. */
function byteLength(data: RawData): number {
    if (typeof data === 'string') return Buffer.byteLength(data)
    if (data instanceof ArrayBuffer) return data.byteLength
    if (Array.isArray(data))
        return data.reduce((total, chunk) => total + chunk.byteLength, 0)
    return data.byteLength
}

function refuse(
    socket: Duplex,
    status: string,
    headers: Readonly<Record<string, string>> = {}
): void {
    const lines = Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join('')
    socket.write(
        `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${lines}\r\n`
    )
    socket.destroy()
}

/**
 * Serves an oRPC router over a persistent websocket, on an http server that already exists.
 *
 * The mesh credential is checked at the upgrade, before a connection exists, so an unauthenticated peer costs one
 * refused request and never holds a socket. After that the connection is the oRPC RPC protocol: calls, streams and event
 * iterators share it, which is what makes the link persistent instead of one connection per request.
 */
export function attachMeshWebSocket<T extends Context>(
    options: MeshWebSocketOptions<T>
): MeshWebSocket {
    const handler = new RPCHandler<T>(options.router)
    const wss = new WebSocketServer({
        noServer: true,
        maxPayload: MAX_FRAME_BYTES,
    })
    const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS
    const alive = new WeakSet()
    // Calls and streams are multiplexed on one connection, so "in flight" is counted per call, not per socket: `ws`
    // only knows when a connection closed, which is what cut streams in half before.
    let inFlight = 0
    let draining = false
    const idle: ((drained: boolean) => void)[] = []

    const settle = (): void => {
        if (inFlight !== 0) return
        for (const resolve of idle.splice(0)) resolve(true)
    }

    const isTrusted = async (
        credential: string | undefined
    ): Promise<boolean> => {
        try {
            return await options.verify(credential)
        } catch {
            return false
        }
    }

    const onUpgrade = async (
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer
    ) => {
        const url = new URL(request.url ?? '/', 'http://mesh')
        if (url.pathname !== options.path) {
            // Nobody else listening for upgrades means nobody will answer: refuse instead of leaving the socket open.
            if (options.server.listenerCount('upgrade') <= 1) {
                refuse(socket, '404 Not Found')
            }
            return
        }
        if (draining) {
            // Shutting down: no new work, whatever the credential proves. The peer retries on another node instead.
            refuse(socket, '503 Service Unavailable')
            return
        }
        if (!(await isTrusted(credentialOf(request)))) {
            // The challenge names the scheme, never the reason: a peer that guessed wrong learns nothing it can use.
            refuse(socket, '401 Unauthorized', {
                'WWW-Authenticate': 'Bearer realm="mesh"',
            })
            return
        }
        // Authenticated, but the peer already holds all it may: the credential is not a licence to exhaust this process.
        if (wss.clients.size >= maxConnections) {
            refuse(socket, '503 Service Unavailable')
            return
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
            ws.binaryType = 'arraybuffer'
            alive.add(ws)
            ws.on('pong', () => alive.add(ws))
            if (options.onBytes !== undefined) {
                const count = options.onBytes
                ws.on('message', (data: RawData) => {
                    count(byteLength(data))
                })
                const send = ws.send.bind(ws) as (...args: unknown[]) => unknown
                ws.send = ((data: RawData, ...rest: unknown[]) => {
                    count(byteLength(data))
                    return send(data, ...rest)
                }) as typeof ws.send
            }
            // Same wiring as oRPC's `upgrade`, but each message's completion is tracked: that promise is what "in
            // flight" means, and it lasts for a stream until the stream ends — a connection count cannot see that.
            ws.on('message', (data: RawData) => {
                inFlight += 1
                const done = (): void => {
                    inFlight -= 1
                    settle()
                }
                void handler
                    .message(ws, data as MeshFrame<T>, {
                        context: (call) => options.context(request, call),
                    })
                    .then(done, done)
            })
            ws.on('close', () => {
                // Aborts what the peer still had open on this socket, so a dropped connection cannot hold the drain.
                void handler.close(ws).catch(() => undefined)
            })
            ws.on('error', () => {
                // A socket error is reported by the close that follows it; an unhandled 'error' would throw.
            })
            wss.emit('connection', ws, request)
        })
    }
    const listener = (request: IncomingMessage, socket: Duplex, head: Buffer) =>
        void onUpgrade(request, socket, head)
    options.server.on('upgrade', listener)

    const keepAlive = setInterval(() => {
        for (const ws of wss.clients) {
            if (!alive.has(ws)) {
                ws.terminate()
                continue
            }
            alive.delete(ws)
            ws.ping()
        }
    }, options.keepAliveMs ?? 15_000)
    keepAlive.unref()

    return {
        size: () => wss.clients.size,
        inFlight: () => inFlight,
        drain: (deadlineMs: number) =>
            new Promise<boolean>((resolve) => {
                draining = true
                if (inFlight === 0) {
                    resolve(true)
                    return
                }
                const timer = setTimeout(
                    () => {
                        // The deadline is an answer, not a leak: the waiter is gone, so a later settle does not call it.
                        const at = idle.indexOf(waiting)
                        if (at !== -1) idle.splice(at, 1)
                        resolve(false)
                    },
                    Math.max(0, deadlineMs)
                )
                const waiting = (drained: boolean): void => {
                    clearTimeout(timer)
                    resolve(drained)
                }
                timer.unref()
                idle.push(waiting)
            }),
        close: () =>
            new Promise<void>((resolve) => {
                draining = true
                // A close during a drain is the deadline arriving: anyone waiting stops waiting, and says so.
                for (const waiting of idle.splice(0)) waiting(false)
                clearInterval(keepAlive)
                options.server.off('upgrade', listener)
                for (const ws of wss.clients) {
                    ws.terminate()
                }
                wss.close(() => {
                    resolve()
                })
            }),
    }
}
