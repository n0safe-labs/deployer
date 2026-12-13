import { createSocket } from 'node:dgram'

import { Context, Effect } from 'effect'

import { nodeAgentLog } from '@/observability/log'

import { RelayMetrics } from '../../modules/mesh/services/relay-metrics.service'

import { relayPortFor } from '../relay-plan/relay-plan'

/** One bound UDP socket. The port exists so a spec can forward datagrams in memory. */
export type UdpHandle = {
    readonly send: (data: Uint8Array, address: string, port: number) => void
    readonly close: () => void
}

export type UdpBinder = (input: {
    readonly bindAddress: string
    readonly port: number
    readonly onMessage: (
        data: Uint8Array,
        from: { readonly address: string; readonly port: number }
    ) => void
}) => UdpHandle

/** The stdlib binder: one IPv4 datagram socket, bound to the relay's overlay address. */
export const dgramBinder: UdpBinder = ({ bindAddress, port, onMessage }) => {
    const socket = createSocket('udp4')
    socket.on('message', (data, remote) => {
        onMessage(data, { address: remote.address, port: remote.port })
    })
    // Binding can fail (address not up yet, port taken). The relay is best effort: log once and leave the socket unbound.
    socket.on('error', (error) => {
        nodeAgentLog.warn(
            `UDP relay socket on ${bindAddress}:${String(port)} failed: ${error.message}`
        )
    })
    socket.bind(port, bindAddress)
    return {
        send: (data, address, targetPort) => {
            socket.send(data, targetPort, address, () => undefined)
        },
        close: () => {
            try {
                socket.close()
            } catch {
                // Already closed: nothing to do.
            }
        },
    }
}

export type RelayTarget = {
    /** The target peer's WireGuard public key: the port is derived from it. */
    readonly targetKey: string
    /** Where the relay re-sends the datagram: the target's `host:port`. */
    readonly endpoint: string
    /** The relay's own overlay address to bind (its peers dial it there). */
    readonly bindAddress: string
}

type Client = {
    readonly socket: UdpHandle
    lastUsed: number
}

const MAX_CLIENTS_PER_TARGET = 64
const CLIENT_IDLE_MS = 120_000
const DEFAULT_RATE_BYTES_PER_SECOND = 8 * 1024 * 1024

const parseEndpoint = (
    endpoint: string
): { readonly address: string; readonly port: number } | null => {
    const separator = endpoint.lastIndexOf(':')
    if (separator <= 0) return null
    const port = Number(endpoint.slice(separator + 1))
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return null
    const address = endpoint.slice(0, separator)
    return address.length > 0 ? { address, port } : null
}

export type RelayForwarderShape = {
    /**
     * Serve `targetKey` on its derived port, re-sending each client's datagrams to the target and the target's replies
     * back to that client. Idempotent: the same target and endpoint keep the socket they already had.
     */
    readonly ensure: (
        target: RelayTarget
    ) => Effect.Effect<void, never, RelayMetrics>
    /** Close every socket. Called on shutdown (and by a spec between cases). */
    readonly stop: () => Effect.Effect<void>
}

/**
 * The UDP relay (NET-073).
 *
 * A member that cannot reach a peer directly sends its WireGuard datagrams to `relay.meshAddress:<derived port>`. The
 * relay forwards them from a per-client upstream socket, so the target's replies land back on the right client without
 * the relay reading or rewriting the WireGuard payload. The relay sees only ciphertext: the tunnel is end-to-end.
 *
 * Bounded: one socket per target plus one upstream socket per active client (64), an idle timeout, and a per-target byte
 * rate. Exceeding any bound drops the datagram and counts it; a relay is a convenience for a partitioned pair, never a
 * bandwidth sink.
 */
export class RelayForwarder extends Context.Service<
    RelayForwarder,
    RelayForwarderShape
>()('node-agent/RelayForwarder') {
    static readonly live = class RelayForwarderImpl implements RelayForwarderShape {
        private readonly targets = new Map<
            string,
            { endpoint: string; socket: UdpHandle }
        >()
        private readonly clients = new Map<string, Map<string, Client>>()
        private readonly windows = new Map<
            string,
            { startedAt: number; bytes: number }
        >()

        constructor(
            private readonly binder: UdpBinder = dgramBinder,
            private readonly now: () => number = () => Date.now(),
            private readonly maxClients: number = MAX_CLIENTS_PER_TARGET,
            private readonly rateBytesPerSecond: number = DEFAULT_RATE_BYTES_PER_SECOND
        ) {}

        ensure(target: RelayTarget) {
            const targets = this.targets
            const clients = this.clients
            const binder = this.binder
            const now = this.now
            return Effect.gen({ self: this }, function* () {
                const metrics = yield* RelayMetrics
                const existing = targets.get(target.targetKey)
                if (existing?.endpoint === target.endpoint) {
                    return
                }
                existing?.socket.close()
                clients.get(target.targetKey)?.forEach((client) => {
                    client.socket.close()
                })
                clients.delete(target.targetKey)

                const destination = parseEndpoint(target.endpoint)
                const port = relayPortFor(target.targetKey)
                const socket = binder({
                    bindAddress: target.bindAddress,
                    port,
                    onMessage: (data, from) => {
                        if (destination === null) {
                            Effect.runSync(metrics.count('udpDropped'))
                            return
                        }
                        if (!this.underRate(target.targetKey, data.length)) {
                            Effect.runSync(metrics.count('udpDropped'))
                            return
                        }
                        const client = this.clientFor(
                            target.targetKey,
                            from,
                            socket
                        )
                        if (client === null) {
                            Effect.runSync(metrics.count('udpDropped'))
                            return
                        }
                        client.lastUsed = now()
                        client.socket.send(
                            data,
                            destination.address,
                            destination.port
                        )
                        Effect.runSync(metrics.count('udpRelayed'))
                    },
                })
                targets.set(target.targetKey, {
                    endpoint: target.endpoint,
                    socket,
                })
                this.evictIdle()
            })
        }

        stop() {
            const targets = this.targets
            const clients = this.clients
            return Effect.sync(() => {
                targets.forEach((target) => {
                    target.socket.close()
                })
                clients.forEach((perTarget) => {
                    perTarget.forEach((client) => {
                        client.socket.close()
                    })
                })
                targets.clear()
                clients.clear()
                this.windows.clear()
            })
        }

        /** One upstream socket per client address, created lazily and reused until it goes idle. */
        private clientFor(
            targetKey: string,
            from: { readonly address: string; readonly port: number },
            downlink: UdpHandle
        ): Client | null {
            const key = `${from.address}:${String(from.port)}`
            const perTarget =
                this.clients.get(targetKey) ?? new Map<string, Client>()
            this.clients.set(targetKey, perTarget)
            const existing = perTarget.get(key)
            if (existing !== undefined) return existing
            if (perTarget.size >= this.maxClients) return null

            const socket = this.binder({
                bindAddress: '0.0.0.0',
                port: 0,
                onMessage: (data) => {
                    downlink.send(data, from.address, from.port)
                },
            })
            const client: Client = { socket, lastUsed: this.now() }
            perTarget.set(key, client)
            return client
        }

        private underRate(targetKey: string, bytes: number): boolean {
            const now = this.now()
            const window = this.windows.get(targetKey)
            if (window === undefined || now - window.startedAt >= 1_000) {
                this.windows.set(targetKey, { startedAt: now, bytes })
                return true
            }
            if (window.bytes + bytes > this.rateBytesPerSecond) return false
            window.bytes += bytes
            return true
        }

        private evictIdle(): void {
            const now = this.now()
            this.clients.forEach((perTarget, targetKey) => {
                perTarget.forEach((client, key) => {
                    if (now - client.lastUsed < CLIENT_IDLE_MS) return
                    client.socket.close()
                    perTarget.delete(key)
                })
                if (perTarget.size === 0) this.clients.delete(targetKey)
            })
        }
    }
}
