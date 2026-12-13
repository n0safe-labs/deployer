import {
    Inject,
    Injectable,
    Logger,
    type OnApplicationShutdown,
} from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/websocket'
import { WebSocket, WebSocketServer } from 'ws'

import { EffectHost } from '@deployer/nest-effect'

import { RelayConfig } from '../../config/relay-config'
import { hashSecret, readBearer } from '../../crypto/relay-secrets'
import { RelayMetrics } from '../../metrics/relay-metrics'
import { SessionStore } from '../../session/store/session-store'
import { SessionService } from '../../session/control/session.service'

import { asAsyncIterable } from './async-iterable'
import { TunnelRegistry } from '../registry/tunnel-registry'
import { toWebSocketLike } from './tunnel-socket'

import type {
    RelayDescribeOutput,
    RelayEventEnvelope,
    RelaySessionRecord,
    RelayTunnelClient,
    RelayTunnelEntry,
} from '../../session/store/session.types'
import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'

const TUNNEL_INFO_TIMEOUT_MS = 10_000

/**
 * The CLI-facing oRPC WebSocket.
 *
 * The CLI dials out and SERVES `setupTunnelContract` with `RPCHandler`; this
 * gateway accepts the authenticated upgrade and binds an RPCLink whose
 * `connect()` returns the accepted socket. There is no `ws.on('message')`
 * switch here: oRPC owns framing, calls and event iterators. The gateway only
 * authenticates, fences one writer per session and pumps sealed events into
 * the relay's fanout.
 */
@Injectable()
export class TunnelGateway implements OnApplicationShutdown {
    private readonly logger = new Logger('RelayTunnel')
    private server: Server | undefined
    private wss: WebSocketServer | undefined
    private keepAlive: ReturnType<typeof setInterval> | undefined
    private readonly alive = new WeakSet<WebSocket>()
    private draining = false

    constructor(
        private readonly adapter: HttpAdapterHost,
        @Inject(EffectHost) private readonly host: EffectHost['Service'],
        @Inject(RelayConfig) private readonly config: RelayConfig['Service'],
        @Inject(SessionStore) private readonly store: SessionStore['Service'],
        @Inject(SessionService)
        private readonly sessions: SessionService['Service'],
        @Inject(TunnelRegistry)
        private readonly registry: TunnelRegistry['Service'],
        @Inject(RelayMetrics)
        private readonly metrics: RelayMetrics['Service']
    ) {}

    /** Call after the Nest HTTP server is listening. Idempotent. */
    attach(): void {
        if (this.server !== undefined) return
        this.server = this.adapter.httpAdapter.getHttpServer() as Server
        this.wss = new WebSocketServer({
            noServer: true,
            maxPayload: this.config.tunnelMaxFrameBytes,
        })
        this.server.on('upgrade', this.onUpgrade)
        this.keepAlive = setInterval(() => {
            if (this.wss === undefined) return
            for (const socket of this.wss.clients) {
                if (!this.alive.has(socket)) {
                    socket.terminate()
                    continue
                }
                this.alive.delete(socket)
                socket.ping()
            }
        }, this.config.heartbeatMs)
        this.keepAlive.unref()
        this.logger.log(`Tunnel listening on ${this.config.tunnelPath}`)
    }

    isDraining(): boolean {
        return this.draining
    }

    async onApplicationShutdown(): Promise<void> {
        await this.close()
    }

    async close(): Promise<void> {
        this.draining = true
        if (this.server !== undefined) {
            this.server.off('upgrade', this.onUpgrade)
            this.server = undefined
        }
        if (this.keepAlive !== undefined) {
            clearInterval(this.keepAlive)
            this.keepAlive = undefined
        }
        const wss = this.wss
        if (wss === undefined) return
        this.wss = undefined
        for (const socket of wss.clients) {
            socket.close(1012, 'relay_shutting_down')
        }
        await new Promise<void>((resolve) => {
            wss.close(() => {
                resolve()
            })
        })
    }

    private readonly onUpgrade = (
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer
    ): void => {
        void this.handleUpgrade(request, socket, head)
    }

    private async handleUpgrade(
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer
    ): Promise<void> {
        const wss = this.wss
        if (wss === undefined) {
            refuse(socket, '503 Service Unavailable')
            return
        }
        const url = new URL(request.url ?? '/', 'http://relay')
        if (url.pathname !== this.config.tunnelPath) {
            if ((this.server?.listenerCount('upgrade') ?? 0) <= 1) {
                refuse(socket, '404 Not Found')
            }
            return
        }
        if (this.draining) {
            refuse(socket, '503 Service Unavailable')
            return
        }
        // A browser cannot set Authorization on an upgrade; an Origin header is
        // therefore a browser (or a proxy imitating one), not a CLI.
        if (request.headers.origin !== undefined) {
            refuse(socket, '403 Forbidden')
            return
        }
        const credential = readBearer(request.headers.authorization)
        if (credential === undefined) {
            refuse(socket, '401 Unauthorized', {
                'WWW-Authenticate': 'Bearer realm="relay-tunnel"',
            })
            return
        }
        const tunnelHash = hashSecret(this.config.credentialPepper, credential)
        const record = await this.host.run(
            this.store.findByTunnelHash(tunnelHash)
        )
        if (record === null) {
            refuse(socket, '401 Unauthorized')
            return
        }
        const explicitSessionId = url.searchParams.get('sessionId')
        if (explicitSessionId !== null && explicitSessionId !== record.id) {
            refuse(socket, '400 Bad Request')
            return
        }
        if (this.expired(record)) {
            refuse(socket, '410 Gone')
            return
        }
        if (wss.clients.size >= 512) {
            refuse(socket, '503 Service Unavailable')
            return
        }

        wss.handleUpgrade(request, socket, head, (ws) => {
            void this.accept(ws, record)
        })
    }

    private async accept(
        socket: WebSocket,
        record: RelaySessionRecord
    ): Promise<void> {
        socket.binaryType = 'arraybuffer'
        this.alive.add(socket)
        socket.on('pong', () => {
            this.alive.add(socket)
        })
        socket.on('error', () => {
            // A socket error is reported by the close event that follows it.
        })

        const link = new RPCLink({
            connect: () => toWebSocketLike(socket),
            reconnect: { enabled: false },
        })
        const client = createORPCClient<RelayTunnelClient>(link)

        let info: RelayDescribeOutput
        try {
            info = await withTimeout(
                client.tunnel.info({}),
                TUNNEL_INFO_TIMEOUT_MS
            )
        } catch {
            socket.close(4003, 'tunnel_info_failed')
            return
        }
        if (!sameDescriptor(record, info)) {
            socket.close(4003, 'protocol_mismatch')
            return
        }

        const abort = new AbortController()
        const pump = this.pump(record.id, client, abort)
        const entry: RelayTunnelEntry = {
            sessionId: record.id,
            socket,
            client,
            connectedAt: Date.now(),
            abort,
            pump,
        }
        await this.host.run(this.registry.register(entry))
        await this.host.run(this.sessions.attachCli(record.id))
        this.metrics.setGauge(
            'relay_tunnels_active',
            this.wss?.clients.size ?? 0
        )

        socket.on('close', () => {
            this.alive.delete(socket)
            abort.abort()
            void this.release(record.id, socket)
        })
    }

    private async release(sessionId: string, socket: WebSocket): Promise<void> {
        const removed = await this.host.run(
            this.registry.remove(sessionId, socket)
        )
        if (removed) {
            await this.host.run(this.sessions.detachCli(sessionId))
        }
        this.metrics.setGauge(
            'relay_tunnels_active',
            this.wss?.clients.size ?? 0
        )
    }

    private async pump(
        sessionId: string,
        client: RelayTunnelClient,
        abort: AbortController
    ): Promise<void> {
        const record = await this.host.run(this.store.get(sessionId))
        const afterSequence =
            record !== null && record.lastEventSequence > 0
                ? record.lastEventSequence
                : undefined
        try {
            const source = (await client.session.events(
                { afterSequence },
                { signal: abort.signal }
            )) as unknown
            for await (const envelope of asAsyncIterable<RelayEventEnvelope>(
                source
            )) {
                if (abort.signal.aborted) break
                if (envelope.sessionId !== sessionId) continue
                await this.host.run(this.sessions.recordEvent(envelope))
            }
        } catch (error: unknown) {
            if (!abort.signal.aborted) {
                this.logger.debug(
                    `Event stream for ${sessionId} ended: ${String(error)}`
                )
            }
        }
    }

    private expired(record: RelaySessionRecord): boolean {
        if (
            record.state === 'expired' ||
            record.state === 'revoked' ||
            record.state === 'completed'
        ) {
            return true
        }
        const now = Date.now()
        return (
            now >= record.expiresAt ||
            (record.idleExpiresAt !== null && now >= record.idleExpiresAt)
        )
    }
}

function sameDescriptor(
    record: RelaySessionRecord,
    info: {
        readonly sessionId: string
        readonly uiVersion: string
        readonly protocolVersion: number
        readonly deploymentVersion: string
        readonly cliPublicKey: string
        readonly cliNonce: string
        readonly keyMac: string
    }
): boolean {
    return (
        info.sessionId === record.id &&
        info.uiVersion === record.uiVersion &&
        info.protocolVersion === record.protocolVersion &&
        info.deploymentVersion === record.deploymentVersion &&
        info.cliPublicKey === record.cliPublicKey &&
        info.cliNonce === record.cliNonce &&
        info.keyMac === record.keyMac
    )
}

function withTimeout<A>(promise: Promise<A>, ms: number): Promise<A> {
    return new Promise<A>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error('tunnel info timed out'))
        }, ms)
        timer.unref()
        promise.then(
            (value) => {
                clearTimeout(timer)
                resolve(value)
            },
            (error: unknown) => {
                clearTimeout(timer)
                reject(
                    error instanceof Error ? error : new Error(String(error))
                )
            }
        )
    })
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
