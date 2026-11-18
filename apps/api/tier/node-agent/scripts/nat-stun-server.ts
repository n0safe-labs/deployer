/**
 * A minimal STUN binding server for the NAT harness (NET-099).
 *
 * Answers every binding request with the source address it saw, XOR-encoded (RFC 5389 §15.2). It keeps no state, so
 * running it inside `wan` on two addresses is enough to ask a NAT two questions from ONE client socket: a full-cone
 * and a port-restricted NAT answer with the same mapped port, a symmetric NAT with a different one.
 *
 * Usage: `bun nat-stun-server.ts [port] [bindAddress]`
 */
import { createSocket } from 'node:dgram'

const PORT = Number(process.argv[2] ?? 34_780)
// Bind the address the client dials, not 0.0.0.0: a wildcard socket answers with the interface's primary address,
// so a second server on another address of the same interface would look like the first and the probe would reject it.
const BIND = process.argv[3] ?? '0.0.0.0'
const MAGIC_COOKIE = 0x2112a442
const BINDING_REQUEST = 0x0001
const BINDING_SUCCESS = 0x0101

const socket = createSocket('udp4')

socket.on('message', (message, rinfo) => {
    if (message.length < 20 || message.readUInt16BE(0) !== BINDING_REQUEST)
        return
    const response = Buffer.alloc(32)
    response.writeUInt16BE(BINDING_SUCCESS, 0)
    response.writeUInt16BE(12, 2)
    response.writeUInt32BE(MAGIC_COOKIE, 4)
    message.copy(response, 8, 8, 20)
    // XOR-MAPPED-ADDRESS: reserved, family IPv4, xor'd port, xor'd address.
    response.writeUInt16BE(0x0020, 20)
    response.writeUInt16BE(8, 22)
    response.writeUInt8(0, 24)
    response.writeUInt8(0x01, 25)
    response.writeUInt16BE(rinfo.port ^ (MAGIC_COOKIE >>> 16), 26)
    const address = rinfo.address.split('.').map(Number)
    const packed =
        ((address[0] ?? 0) << 24) |
        ((address[1] ?? 0) << 16) |
        ((address[2] ?? 0) << 8) |
        (address[3] ?? 0)
    response.writeUInt32BE((packed ^ MAGIC_COOKIE) >>> 0, 28)
    socket.send(response, rinfo.port, rinfo.address)
})

socket.bind(PORT, BIND, () => {
    const bound = socket.address()
    console.log(`stun server on ${String(bound.address)}:${String(bound.port)}`)
})
