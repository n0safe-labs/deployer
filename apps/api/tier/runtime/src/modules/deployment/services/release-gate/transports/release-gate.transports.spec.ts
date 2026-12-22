import { createServer as createHttpServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { SmokeHttpTransport } from './http-smoke.adapter'
import { SmokeScriptAdapter } from './script-smoke.adapter'
import { SmokeTcpProbe } from './tcp-smoke.adapter'

describe('live release gate adapters', () => {
    it('performs a real HTTP request against a local server and reports status/body', async () => {
        const server = createHttpServer((_request, response) => {
            response.writeHead(200, { 'content-type': 'text/plain' })
            response.end('healthy')
        })
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        )
        const address = server.address()
        if (address === null || typeof address === 'string') {
            server.close()
            throw new Error('expected TCP address')
        }
        try {
            const adapter = new SmokeHttpTransport.live()
            const result = await Effect.runPromise(
                adapter.request({
                    url: `http://127.0.0.1:${String(address.port)}/health`,
                    method: 'GET',
                    headers: {},
                    body: null,
                    timeoutMs: 2_000,
                })
            )
            expect(result).toMatchObject({
                status: 200,
                body: 'healthy',
                timedOut: false,
                error: null,
            })
        } finally {
            await new Promise<void>((resolve) =>
                server.close(() => {
                    resolve()
                })
            )
        }
    })

    it('performs a real TCP connect and reports a refused port', async () => {
        const server = createTcpServer()
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        )
        const address = server.address()
        if (address === null || typeof address === 'string') {
            server.close()
            throw new Error('expected TCP address')
        }
        const openPort = address.port
        const closedServer = createTcpServer()
        await new Promise<void>((resolve) =>
            closedServer.listen(0, '127.0.0.1', resolve)
        )
        const closedAddress = closedServer.address()
        if (closedAddress === null || typeof closedAddress === 'string') {
            server.close()
            closedServer.close()
            throw new Error('expected TCP address')
        }
        const closedPort = closedAddress.port
        await new Promise<void>((resolve) =>
            closedServer.close(() => {
                resolve()
            })
        )
        try {
            const adapter = new SmokeTcpProbe.live()
            expect(
                await Effect.runPromise(
                    adapter.connect({
                        host: '127.0.0.1',
                        port: openPort,
                        timeoutMs: 1_000,
                    })
                )
            ).toMatchObject({ connected: true, timedOut: false })
            expect(
                await Effect.runPromise(
                    adapter.connect({
                        host: '127.0.0.1',
                        port: closedPort,
                        timeoutMs: 1_000,
                    })
                )
            ).toMatchObject({ connected: false })
        } finally {
            await new Promise<void>((resolve) =>
                server.close(() => {
                    resolve()
                })
            )
        }
    })

    it('refuses a script check when DockerEngine is absent', async () => {
        const adapter = new SmokeScriptAdapter.live()
        const result = await Effect.runPromise(
            adapter.run({
                name: 'migrate',
                argv: ['true'],
                containerName: 'candidate',
                swarmServiceName: null,
                timeoutMs: 1_000,
            })
        )
        expect(result).toMatchObject({
            exitCode: null,
            refusalCode: 'script_adapter_failed',
            dependency: 'DockerEngine',
        })
    })

    it('executes a script inside the candidate through injected DockerEngine', async () => {
        const capture = vi.fn(() =>
            Effect.succeed({ exitCode: 3, output: 'failed' })
        )
        const docker = {
            exec: { capture },
            containers: { list: vi.fn(() => Effect.succeed([])) },
        }
        const adapter = new SmokeScriptAdapter.live()
        const result = await Effect.runPromise(
            adapter
                .run({
                    name: 'migrate',
                    argv: ['node', 'check.js'],
                    containerName: 'candidate',
                    swarmServiceName: null,
                    timeoutMs: 1_000,
                })
                .pipe(Effect.provideService(DockerEngine, docker as never))
        )
        expect(capture).toHaveBeenCalledWith('candidate', ['node', 'check.js'])
        expect(result).toEqual({
            exitCode: 3,
            timedOut: false,
            error: null,
        })

        const swarmDocker = {
            exec: {
                capture: vi.fn(() =>
                    Effect.succeed({ exitCode: 0, output: '' })
                ),
            },
            containers: {
                list: vi.fn(() =>
                    Effect.succeed([{ Id: 'task-container', State: 'running' }])
                ),
            },
        }
        const swarmResult = await Effect.runPromise(
            adapter
                .run({
                    name: 'swarm-check',
                    argv: ['true'],
                    containerName: null,
                    swarmServiceName: 'app-canary-run',
                    timeoutMs: 1_000,
                })
                .pipe(Effect.provideService(DockerEngine, swarmDocker as never))
        )
        expect(swarmDocker.containers.list).toHaveBeenCalledWith({
            filters: {
                label: ['com.docker.swarm.service.name=app-canary-run'],
            },
        })
        expect(swarmResult.exitCode).toBe(0)
    })
})
