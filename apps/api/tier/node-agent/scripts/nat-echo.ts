/**
 * UDP echo helper for the NAT harness (NET-099).
 *
 * Three modes, each printing one JSON line, so the shell can assert on it:
 *
 *   server <ip> <port>                  echo every datagram back to its sender (a peer or the relay)
 *   send   <ip:port> <timeoutMs>        bind ephemeral, send a marker, print {"reply":"…"|null,"from":…}
 *   bind   <port> <ip:port> <holdMs> [readyFile]
 *                                      bind the WireGuard listen port, ping <ip:port>, then keep listening for
 *                                      `holdMs`; print {"replyFromPeer":…,"unsolicited":[…]}. Every datagram is
 *                                      echoed, so a stranger's probe gets an answer only when the NAT let it in.
 *                                      `readyFile` is written once the peer answered (or after one second), so the
 *                                      harness knows the mapping exists before it lets a stranger probe it.
 *
 * `bind` is what separates a full-cone NAT (a stranger reaches the mapping) from port-restricted and symmetric
 * (the stranger is dropped). `send` at the relay address proves the outbound path every NAT type still has.
 */
import { createSocket } from 'node:dgram'
import { writeFileSync } from 'node:fs'

const MARKER = 'nat-e2e'

type Endpoint = { readonly address: string; readonly port: number }

function endpointOf(value: string): Endpoint {
    const separator = value.lastIndexOf(':')
    return {
        address: value.slice(0, separator),
        port: Number(value.slice(separator + 1)),
    }
}

const [mode, ...rest] = process.argv.slice(2)

if (mode === 'server') {
    const ip = rest[0] ?? '0.0.0.0'
    const port = Number(rest[1] ?? 0)
    const socket = createSocket('udp4')
    socket.on('message', (message, from) => {
        socket.send(message, from.port, from.address)
    })
    socket.bind(port, ip, () => {
        console.log(JSON.stringify({ listening: true, ip, port }))
    })
} else if (mode === 'send') {
    const endpoint = endpointOf(rest[0] ?? '')
    const timeoutMs = Number(rest[1] ?? 1_000)
    const socket = createSocket('udp4')
    socket.bind(0, '0.0.0.0', () => {
        socket.send(MARKER, endpoint.port, endpoint.address, () => undefined)
    })
    let answered = false
    const done = (from: Endpoint | null) => {
        if (answered) return
        answered = true
        clearTimeout(timer)
        socket.close()
        console.log(
            JSON.stringify(
                from === null
                    ? { reply: null }
                    : { reply: MARKER, from }
            )
        )
    }
    const timer = setTimeout(() => {
        done(null)
    }, timeoutMs)
    socket.on('message', (message, from) => {
        if (message.toString() === MARKER) done(from)
    })
} else if (mode === 'bind') {
    const port = Number(rest[0] ?? 0)
    const peer = endpointOf(rest[1] ?? '')
    const holdMs = Number(rest[2] ?? 2_000)
    const readyPath = rest[3]
    const socket = createSocket('udp4')
    const unsolicited: string[] = []
    let replyFromPeer: string | null = null
    let ready = false
    const announce = () => {
        if (ready || readyPath === undefined) return
        ready = true
        writeFileSync(readyPath, 'ready')
    }
    // One second without the peer is still "ready": the shell's own `replyFromPeer` assertion must report the real
    // failure instead of the harness hanging on a missing ready file.
    const readyTimer = setTimeout(announce, 1_000)
    socket.on('message', (message, from) => {
        const source = `${from.address}:${String(from.port)}`
        if (source === `${peer.address}:${String(peer.port)}`) {
            if (message.toString() === MARKER) {
                replyFromPeer = source
                clearTimeout(readyTimer)
                announce()
            }
            return
        }
        // Only a stranger is echoed back: echoing the peer would ping-pong with the echo server.
        socket.send(message, from.port, from.address)
        if (!unsolicited.includes(source)) unsolicited.push(source)
    })
    socket.bind(port, '0.0.0.0', () => {
        socket.send(MARKER, peer.port, peer.address, () => undefined)
    })
    setTimeout(() => {
        socket.close()
        announce()
        console.log(JSON.stringify({ replyFromPeer, unsolicited }))
    }, holdMs)
} else {
    console.error(
        'usage: bun nat-echo.ts server <ip> <port> | send <ip:port> <timeoutMs> | bind <port> <ip:port> <holdMs>'
    )
    process.exit(2)
}
