import { createSocket, type Socket } from 'node:dgram'

import {
    DNS_TYPE_A,
    dnsRcode,
    encodeDnsAnswer,
    parseDnsQuestion,
} from './mesh-dns-wire'

import type { MeshDnsLookup } from '../../modules/mesh/rules/mesh-dns/mesh-dns'

export type MeshDnsListenerOptions = {
    /** The addresses to bind, e.g. `127.0.0.1` and the node's overlay address. Empty means the stub is off. */
    readonly addresses: readonly string[]
    readonly port: number
    readonly resolve: (name: string) => Promise<MeshDnsLookup>
    readonly onError?: (error: unknown) => void
}

export type MeshDnsListener = {
    readonly addresses: readonly string[]
    readonly stop: () => void
}

/**
 * The UDP face of the mesh resolver.
 *
 * One socket per address, A/IN only, no recursion and no forwarding: a query this agent cannot answer from its own plan
 * is NXDOMAIN or REFUSED, never a public answer. Binding :53 needs the privilege and (for the host resolver to use it)
 * a routing domain on the overlay interface, so it is strictly opt-in through the deployment's environment; unsetting
 * the addresses takes it away again.
 */
export function startMeshDnsListener(
    options: MeshDnsListenerOptions
): MeshDnsListener {
    const sockets: Socket[] = []

    for (const address of options.addresses) {
        const socket = createSocket('udp4')
        socket.on('error', (error) => {
            options.onError?.(error)
            socket.close()
        })
        socket.on('message', (message, remote) => {
            const question = parseDnsQuestion(message)
            if (question === null) return
            if (question.type !== DNS_TYPE_A) {
                const answer = encodeDnsAnswer(message, [], dnsRcode.notimp)
                if (answer !== null) {
                    socket.send(answer, remote.port, remote.address)
                }
                return
            }
            void options
                .resolve(question.name)
                .then((result) => {
                    const answer =
                        result.status === 'answer'
                            ? encodeDnsAnswer(
                                  message,
                                  result.addresses,
                                  dnsRcode.noerror
                              )
                            : encodeDnsAnswer(
                                  message,
                                  [],
                                  result.status === 'nxdomain'
                                      ? dnsRcode.nxdomain
                                      : dnsRcode.refused
                              )
                    if (answer !== null) {
                        socket.send(answer, remote.port, remote.address)
                    }
                })
                .catch((error: unknown) => {
                    options.onError?.(error)
                })
        })
        socket.bind(options.port, address)
        sockets.push(socket)
    }

    return {
        addresses: options.addresses,
        stop() {
            for (const socket of sockets) {
                try {
                    socket.close()
                } catch {
                    // An already-closed socket is the expected state on a second stop.
                }
            }
        },
    }
}
