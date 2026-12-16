#!/usr/bin/env bun
/**
 * Fixture node agent for wrapper tests: binds NODE_AGENT_RUNTIME_SOCKET and
 * stays alive without printing READY (the wrapper prints it).
 */
import { createServer } from 'node:net'

const socketPath = process.env.NODE_AGENT_RUNTIME_SOCKET
if (socketPath === undefined || socketPath === '') {
    process.stderr.write('NODE_AGENT_RUNTIME_SOCKET is not set\n')
    process.exit(2)
}
const server = createServer((socket) => {
    socket.end(
        'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}'
    )
})
server.listen(socketPath)
process.once('SIGTERM', () => {
    server.close()
    process.exit(0)
})
process.once('SIGINT', () => {
    server.close()
    process.exit(0)
})
