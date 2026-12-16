#!/usr/bin/env bun
/**
 * Minimal stand-in for a real node agent in offline harness tests.
 * Binds a Unix socket, prints `READY <path>`, and exits on SIGTERM.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const directory = mkdtempSync(join(tmpdir(), 'g05-ready-agent-'))
const socketPath = join(directory, 'runtime.sock')
const server = createServer((socket) => {
    socket.once('data', () => {
        socket.end(
            'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}'
        )
    })
})
server.listen(socketPath, () => {
    process.stdout.write(`READY ${socketPath}\n`)
})
const cleanup = (): void => {
    server.close()
    rmSync(directory, { recursive: true, force: true })
    process.exit(0)
}
process.once('SIGTERM', cleanup)
process.once('SIGINT', cleanup)
