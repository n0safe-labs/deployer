/**
 * Asks ONE UDP socket what public address it has, from each server named (NET-099).
 *
 * The agent's own `stunReflexiveAddress` opens a socket per server, which is right for discovery but cannot tell
 * NAT behaviours apart: a symmetric NAT then looks the same as a full-cone one. This probe holds the socket open
 * across every question, so the mapped PORTS it prints are the NAT's mapping decision. It prints JSON:
 *
 *   {"a":{"address":"…","port":34780},"b":{"address":"…","port":40123}}
 *
 * Imported helpers are the agent's own STUN codec, so the probe and the agent cannot disagree about the wire format.
 */
import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { lookup } from 'node:dns/promises'

import {
    STUN_TRANSACTION_ID_LENGTH,
    decodeBindingResponse,
    encodeBindingRequest,
} from '../src/network/stun'

type Mapped = { address: string; port: number }

async function ask(
    socket: ReturnType<typeof createSocket>,
    server: string,
    timeoutMs: number
): Promise<Mapped> {
    const separator = server.lastIndexOf(':')
    const host = separator > 0 ? server.slice(0, separator) : server
    const port = separator > 0 ? Number(server.slice(separator + 1)) : 3478
    const { address } = await lookup(host)
    const transactionId = randomBytes(STUN_TRANSACTION_ID_LENGTH)
    return new Promise<Mapped>((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off('message', onMessage)
            reject(
                new Error(
                    `${server} did not answer within ${String(timeoutMs)} ms`
                )
            )
        }, timeoutMs)
        const onMessage = (
            message: Buffer,
            rinfo: { address: string; port: number }
        ) => {
            if (rinfo.address !== address || rinfo.port !== port) return
            const mapped = decodeBindingResponse(message, transactionId)
            if (mapped === null) return
            clearTimeout(timer)
            socket.off('message', onMessage)
            resolve(mapped)
        }
        socket.on('message', onMessage)
        socket.send(
            encodeBindingRequest(transactionId),
            port,
            address,
            (error) => {
                if (error) {
                    clearTimeout(timer)
                    socket.off('message', onMessage)
                    reject(error)
                }
            }
        )
    })
}

const [first, second] = process.argv.slice(2)
if (first === undefined || second === undefined) {
    console.error('usage: bun nat-probe.ts <stun1:host:port> <stun2:host:port>')
    process.exit(2)
}

const socket = createSocket('udp4')
try {
    const a = await ask(socket, first, 3_000)
    const b = await ask(socket, second, 3_000)
    console.log(JSON.stringify({ a, b }))
} finally {
    socket.close()
}
