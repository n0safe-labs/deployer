import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { TestUnixTransport } from './testing/test-socket'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type { TestUnixAuthProvider } from './testing/test-socket'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_1',
    serviceId: 'svc_api',
    deploymentId: 'dep_1',
    projectId: 'prj_1',
    environment: 'test',
    node: 'node_a',
    scopes: ['runtime:read'],
    expiresAt: Date.now() + 60_000,
}

const auth: TestUnixAuthProvider = {
    verify: () => Promise.resolve(PRINCIPAL),
}

/** A directory and path the socket lifecycle tests own. */
function prepare(): { directory: string; socketPath: string } {
    const directory = mkdtempSync(join(tmpdir(), 'effect-unix-'))
    return { directory, socketPath: join(directory, 'transport.sock') }
}

function listen(server: Server, path: string): Promise<void> {
    return new Promise<void>((resolve) => {
        server.listen(path, () => {
            resolve()
        })
    })
}

function close(server: Server): Promise<void> {
    return new Promise<void>((resolve) => {
        server.close(() => {
            resolve()
        })
    })
}

/**
 * Leaves a socket file behind without a listener.
 *
 * `server.close()` removes the path, so a closed server is not a stale socket.
 * A child that listens and exits without closing is the real state a crashed
 * process leaves: the kernel removes the listener, not the file.
 */
function leaveStaleSocket(path: string): Promise<void> {
    const script = [
        "const net = require('node:net')",
        'const server = net.createServer()',
        'server.listen(process.env.SOCKET_PATH, () => {',
        '  setTimeout(() => process.exit(0), 25)',
        '})',
    ].join('\n')

    return new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ['-e', script], {
            env: { ...process.env, SOCKET_PATH: path },
            stdio: 'ignore',
        })
        child.once('error', reject)
        child.once('exit', (code) => {
            if (code === 0) {
                resolve()
                return
            }
            reject(new Error(`stale-socket child exited with ${String(code)}`))
        })
    })
}

describe('unix socket lifecycle', () => {
    it('replaces a stale socket file left by a closed server', async () => {
        const { directory, socketPath } = prepare()
        // A process that exits without closing leaves the file behind; the
        // kernel removes the listener, not the path.
        await leaveStaleSocket(socketPath)
        expect(existsSync(socketPath)).toBe(true)

        let transport: TestUnixTransport | undefined
        try {
            transport = await TestUnixTransport.start({
                router: {},
                auth,
                socketPath,
            })
            expect(transport.service.isListening()).toBe(true)
        } finally {
            if (transport !== undefined) await transport.stop()
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('refuses to unlink a socket another process is listening on', async () => {
        const { directory, socketPath } = prepare()
        const connected = new Set<Socket>()
        const live = createServer((socket) => {
            connected.add(socket)
            socket.once('close', () => {
                connected.delete(socket)
            })
            socket.end()
        })
        await listen(live, socketPath)

        try {
            await expect(
                TestUnixTransport.start({ router: {}, auth, socketPath })
            ).rejects.toThrow(/live process is listening/i)

            // The live process keeps its socket and keeps serving.
            expect(existsSync(socketPath)).toBe(true)
            expect(live.listening).toBe(true)
        } finally {
            for (const socket of connected) socket.destroy()
            await close(live)
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('removes the ready marker and the socket on stop', async () => {
        const { directory, socketPath } = prepare()

        try {
            const transport = await TestUnixTransport.start({
                router: {},
                auth,
                socketPath,
            })
            expect(existsSync(transport.readyFilePath)).toBe(true)

            await transport.stop()

            expect(existsSync(socketPath)).toBe(false)
            expect(existsSync(transport.readyFilePath)).toBe(false)
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })
})
