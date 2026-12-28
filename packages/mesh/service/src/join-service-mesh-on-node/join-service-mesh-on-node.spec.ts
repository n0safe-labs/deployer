import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

import { type ClientContext } from '@orpc/client'
import { os } from '@orpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import { openWebSocketConnection, pooledLink } from '@deployer/mesh-client'
import { attachMeshWebSocket } from '@deployer/mesh-server'
import { MESH_WEBSOCKET_PATH } from '@deployer/node-agent-contracts'

import {
    type AdvertiseUrlResolution,
    joinServiceMeshOnNode,
    resolveAdvertiseUrl,
    type JoinOnNodeOptions,
} from './join-service-mesh-on-node'

import type { AddressInfo } from 'node:net'

const reasonOf = (resolution: AdvertiseUrlResolution): string =>
    resolution.ok ? '' : resolution.reason

describe('resolveAdvertiseUrl', () => {
    it('accepts an explicit websocket URL with a host and a port', () => {
        expect(
            resolveAdvertiseUrl({
                env: { MESH_ADVERTISE_URL: 'ws://10.88.4.7:3103/mesh/ws' },
                port: 3103,
            })
        ).toEqual({ ok: true, url: 'ws://10.88.4.7:3103/mesh/ws' })
    })

    it('refuses a docker-generated hostname an explicit URL names, because peers cannot resolve it', () => {
        const resolution = resolveAdvertiseUrl({
            env: {
                MESH_ADVERTISE_URL: 'ws://a1b2c3d4e5f6:3103/mesh/ws',
            },
            port: 3103,
        })

        expect(resolution.ok).toBe(false)
        expect(reasonOf(resolution)).toContain('docker-generated')
        expect(reasonOf(resolution)).toContain('a1b2c3d4e5f6')
    })

    it('refuses the derived fallback when the machine hostname is a docker-generated one and names the variable to set', () => {
        const resolution = resolveAdvertiseUrl({
            env: {},
            port: 3103,
            hostname: 'a1b2c3d4e5f6',
        })

        expect(resolution.ok).toBe(false)
        expect(reasonOf(resolution)).toContain('a1b2c3d4e5f6')
        expect(reasonOf(resolution)).toContain('MESH_ADVERTISE_URL')
        expect(reasonOf(resolution)).toContain('MESH_ADVERTISE_HOST')
    })

    it('refuses an explicit IPv4 host outside the configured swarm prefix', () => {
        const resolution = resolveAdvertiseUrl({
            env: {
                MESH_ADVERTISE_URL: 'ws://192.168.1.10:3103/mesh/ws',
                MESH_SWARM_CIDR: '10.88.0.0/16',
            },
            port: 3103,
        })

        expect(resolution.ok).toBe(false)
        expect(reasonOf(resolution)).toContain('MESH_SWARM_CIDR')
        expect(reasonOf(resolution)).toContain('192.168.1.10')
    })

    it('uses MESH_ADVERTISE_HOST with the service port when no URL is set', () => {
        expect(
            resolveAdvertiseUrl({
                env: { MESH_ADVERTISE_HOST: 'project-host' },
                port: 3103,
            })
        ).toEqual({ ok: true, url: 'ws://project-host:3103/mesh/ws' })
    })

    it('derives the advertised URL from the machine hostname and the service port when nothing is set', () => {
        expect(
            resolveAdvertiseUrl({
                env: {},
                port: 3103,
                hostname: 'node-a.example',
            })
        ).toEqual({ ok: true, url: 'ws://node-a.example:3103/mesh/ws' })
    })

    it('refuses a loopback fallback and points the operator at the explicit variables', () => {
        for (const fallback of ['localhost', '127.0.0.1', '::1']) {
            const resolution = resolveAdvertiseUrl({
                env: {},
                port: 3103,
                hostname: fallback,
            })

            expect(resolution.ok).toBe(false)
            expect(reasonOf(resolution)).toContain(fallback)
            expect(reasonOf(resolution)).toContain('MESH_ADVERTISE_URL')
        }
    })

    it('refuses an invalid MESH_SWARM_CIDR instead of joining with a guard no address can pass', () => {
        const resolution = resolveAdvertiseUrl({
            env: {
                MESH_ADVERTISE_URL: 'ws://10.88.4.7:3103/mesh/ws',
                MESH_SWARM_CIDR: '10.88.0.0/33',
            },
            port: 3103,
        })

        expect(resolution.ok).toBe(false)
        expect(reasonOf(resolution)).toContain('MESH_SWARM_CIDR=10.88.0.0/33')
    })
})

describe('joinServiceMeshOnNode', () => {
    const dirs: string[] = []
    afterEach(() => {
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true })
    })

    it('runs the service as it always did when the node has no agent, and says so', () => {
        const log = vi.fn()

        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: 3103,
            server: createServer(),
            contracts: [],
            env: { NODE_AGENT_SOCKET: '/nowhere/agent.sock' },
            log,
        })

        expect(membership).toBeUndefined()
        expect(log).toHaveBeenCalledWith(
            '[project] No mesh agent at /nowhere/agent.sock: running without the mesh'
        )
    })

    it('emits a structured JSON line by default instead of raw console output', () => {
        const write = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true)
        const consoleLog = vi
            .spyOn(console, 'log')
            .mockImplementation(() => undefined)
        try {
            const membership = joinServiceMeshOnNode({
                service: 'project',
                port: 3103,
                server: createServer(),
                contracts: [],
                env: { NODE_AGENT_SOCKET: '/nowhere/agent.sock' },
            })

            expect(membership).toBeUndefined()
            expect(consoleLog).not.toHaveBeenCalled()
            expect(write).toHaveBeenCalledTimes(1)
            const line = String(write.mock.calls[0]?.[0])
            expect(line.endsWith('\n')).toBe(true)
            expect(JSON.parse(line)).toEqual({
                timestamp: expect.stringMatching(
                    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
                ),
                level: 'INFO',
                scope: 'mesh',
                message:
                    '[project] No mesh agent at /nowhere/agent.sock: running without the mesh',
            })
        } finally {
            write.mockRestore()
            consoleLog.mockRestore()
        }
    })

    it('disables the mesh with one actionable log line when the advertises URL cannot be reached', () => {
        const directory = mkdtempSync(join(tmpdir(), 'on-node-'))
        dirs.push(directory)
        const socket = join(directory, 'agent.sock')
        writeFileSync(socket, '')
        const log = vi.fn()

        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: 3103,
            server: createServer(),
            contracts: [],
            env: {
                NODE_AGENT_SOCKET: socket,
                MESH_ADVERTISE_URL: 'ws://a1b2c3d4e5f6:3103/mesh/ws',
            },
            log,
        })

        expect(membership).toBeUndefined()
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('[project] Mesh disabled:')
        )
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('docker-generated')
        )
    })

    it('disables the mesh when MESH_SWARM_CIDR is invalid rather than joining with an impossible guard', () => {
        const directory = mkdtempSync(join(tmpdir(), 'on-node-'))
        dirs.push(directory)
        const socket = join(directory, 'agent.sock')
        writeFileSync(socket, '')
        const log = vi.fn()

        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: 3103,
            server: createServer(),
            contracts: [],
            env: {
                NODE_AGENT_SOCKET: socket,
                MESH_SWARM_CIDR: '10.88.0.0/33',
            },
            log,
        })

        expect(membership).toBeUndefined()
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('MESH_SWARM_CIDR=10.88.0.0/33')
        )
    })

    it('joins when there is an agent, advertising the address the deployment gave it', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'on-node-'))
        dirs.push(directory)
        const socket = join(directory, 'agent.sock')
        writeFileSync(socket, '')
        const log = vi.fn()

        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: 3103,
            server: createServer(),
            contracts: [],
            env: {
                NODE_AGENT_SOCKET: socket,
                MESH_ADVERTISE_URL: 'ws://project-host:3103/mesh/ws',
            },
            log,
        })

        expect(membership).toBeDefined()
        expect(log).toHaveBeenCalledWith(
            `[project] Joined the mesh through ${socket}, advertised at ws://project-host:3103/mesh/ws`
        )
        await membership?.stop()
    })

    it('names the socket and the errno when it exists but the first registration fails, and still returns the membership', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'on-node-'))
        dirs.push(directory)
        // The socket file exists, but nothing listens on it: exactly the state of an agent that died under its services.
        const socket = join(directory, 'agent.sock')
        writeFileSync(socket, '')
        const log = vi.fn()

        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: 3103,
            server: createServer(),
            contracts: [],
            env: {
                NODE_AGENT_SOCKET: socket,
                MESH_ADVERTISE_URL: 'ws://project-host:3103/mesh/ws',
            },
            log,
        })

        expect(membership).toBeDefined()
        await vi.waitFor(
            () => {
                expect(log).toHaveBeenCalledWith(
                    expect.stringContaining(
                        `agent socket ${socket} exists but the first registration failed`
                    )
                )
            },
            { timeout: 5_000 }
        )
        const failure = (log.mock.calls as [string][])
            .map(([message]) => message)
            .find((message) => message.includes('first registration failed'))
        // The socket, and why: the errno when the transport keeps it, its own message when it wraps it away.
        expect(failure).toContain(socket)
        expect(failure).toMatch(/\((?:[A-Z][A-Z0-9_]+|.+)\)/)
        await membership?.stop()
    })

    describe('the peer class', () => {
        /** An agent that answers over its socket: it takes beats, vouches for peers, and knows its own node id. */
        async function fakeAgent(nodeId: string) {
            const directory = mkdtempSync(join(tmpdir(), 'on-node-'))
            dirs.push(directory)
            const socket = join(directory, 'agent.sock')
            const server = createServer()
            const gateway = attachMeshWebSocket({
                server,
                path: MESH_WEBSOCKET_PATH,
                router: {
                    directory: {
                        register: os
                            .input(z.any())
                            .handler(({ input }) => input),
                    },
                    access: {
                        verify: os.input(z.any()).handler(() => ({ ok: true })),
                    },
                    roster: {
                        view: os.input(z.any()).handler(() => ({
                            self: {
                                nodeId,
                                address: 'ws://agent',
                                overlay: null,
                                labels: {},
                            },
                            agents: [],
                        })),
                    },
                    node: {
                        status: os.input(z.any()).handler(() => ({
                            agentId: nodeId,
                            swarmId: 'swarm-1',
                            load: {
                                eventLoopLagMs: 2,
                                bytesPerSecond: 10,
                                openStreams: 1,
                            },
                            interfaceUp: true,
                            meshAddress: null,
                            listenPort: 51_820,
                            peers: [],
                        })),
                    },
                } as never,
                verify: () => true,
                context: () => ({}),
            })
            await new Promise<void>((resolve) => server.listen(socket, resolve))
            return async () => {
                await gateway.close()
                await new Promise<void>((resolve) =>
                    server.close(() => {
                        resolve()
                    })
                )
            }
        }

        /** A caller the agent vouches for, reaching the service's own mesh websocket. */
        function callerTo(http: Server) {
            const address = `ws://127.0.0.1:${String((http.address() as AddressInfo).port)}${MESH_WEBSOCKET_PATH}`
            return pooledLink<ClientContext>({
                target: address,
                maxConnections: 1,
                multiplex: 8,
                idleMs: 1_000,
                open: () =>
                    Promise.resolve(
                        openWebSocketConnection({
                            url: address,
                            credential: 'swarm',
                            reconnectDelayMs: 10,
                        })
                    ),
            })
        }

        async function service(
            options: { readonly routers?: JoinOnNodeOptions['routers'] } = {}
        ) {
            const stopAgent = await fakeAgent('node-a')
            const http = createServer()
            await new Promise<void>((resolve) =>
                http.listen(0, '127.0.0.1', resolve)
            )
            const socket = join(dirs[dirs.length - 1]!, 'agent.sock')

            const membership = joinServiceMeshOnNode({
                service: 'project',
                port: (http.address() as AddressInfo).port,
                server: http,
                contracts: [],
                keys: () => ['project:p-1'],
                env: {
                    NODE_AGENT_SOCKET: socket,
                    // The fallback hostname of the machine a spec runs on is not a promise; name the host a
                    // deployment would so the test does not depend on the CI container's hostname.
                    MESH_ADVERTISE_HOST: 'project-host',
                },
                log: () => undefined,
                ...options,
            })

            return {
                http,
                membership,
                stop: async () => {
                    await membership?.stop()
                    await new Promise<void>((resolve) =>
                        http.close(() => {
                            resolve()
                        })
                    )
                    await stopAgent()
                },
            }
        }

        it('serves peers.info over the mesh, from the replica id it registered and the keys it beats with', async () => {
            const project = await service()
            const link = callerTo(project.http)

            const info = await link.call(['peers', 'info'], {}, { context: {} })

            expect(info).toEqual({
                service: 'project',
                replicaId: `project-${hostname()}`,
                nodeId: 'node-a',
                load: { eventLoopLagMs: 2, bytesPerSecond: 10, openStreams: 1 },
                keys: ['project:p-1'],
            })
            await link.closeAll()
            await project.stop()
        })

        it("mounts the service's own peer procedures beside info, and never over it", async () => {
            const project = await service({
                routers: {
                    peer: {
                        peers: { ask: os.handler(() => ({ asked: true })) },
                    } as never,
                },
            })
            const link = callerTo(project.http)

            await expect(
                link.call(['peers', 'ask'], {}, { context: {} })
            ).resolves.toEqual({ asked: true })
            await expect(
                link.call(['peers', 'info'], {}, { context: {} })
            ).resolves.toMatchObject({ replicaId: `project-${hostname()}` })

            await link.closeAll()
            await project.stop()
        })
    })
})
