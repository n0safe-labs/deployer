import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { os, type RouterClient } from '@orpc/server'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import {
    createMeshClient,
    openWebSocketConnection,
    pooledLink,
} from '@deployer/mesh-client'

import {
    MAX_FRAME_BYTES,
    type MeshWebSocket,
    attachMeshWebSocket,
} from './mesh-websocket'

import type { ClientContext } from '@orpc/client'
import type { AddressInfo } from 'node:net'

const SECRET = 'mesh-server-spec-secret'

async function* count(to: number): AsyncGenerator<number> {
    for (let n = 1; n <= to; n += 1) {
        await Promise.resolve()
        yield n
    }
}

const router = {
    echo: os
        .input(z.object({ text: z.string() }))
        .handler(({ input }) => ({ text: input.text })),
    count: os
        .input(z.object({ to: z.number() }))
        .handler(({ input }) => count(input.to)),
}

describe('attachMeshWebSocket', () => {
    let server: Server
    let gateway: MeshWebSocket
    let origin: string

    beforeEach(async () => {
        server = createServer((_request, response) =>
            response.writeHead(404).end()
        )
        gateway = attachMeshWebSocket<ClientContext>({
            server,
            path: '/mesh/ws',
            router: router as never,
            verify: (credential) => credential === SECRET,
            context: () => ({}),
            keepAliveMs: 50,
        })
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        )
        origin = `ws://127.0.0.1:${String((server.address() as AddressInfo).port)}`
    })

    afterEach(async () => {
        await gateway.close()
        await new Promise<void>((resolve) =>
            server.close(() => {
                resolve()
            })
        )
    })

    const clientTo = (credential: string | undefined, path = '/mesh/ws') => {
        const link = pooledLink<ClientContext>({
            target: 'server',
            maxConnections: 1,
            multiplex: 8,
            idleMs: 1_000,
            open: () =>
                Promise.resolve(
                    openWebSocketConnection({
                        url: `${origin}${path}`,
                        credential,
                        reconnectDelayMs: 10,
                    })
                ),
        })
        return {
            link,
            client: createMeshClient<RouterClient<typeof router>>(link),
        }
    }

    it('carries the credential in the upgrade headers, never in the URL', async () => {
        const presented: { url?: string; authorization?: string } = {}
        server.on('upgrade', (request) => {
            presented.url = request.url
            presented.authorization = request.headers.authorization
        })
        const { link, client } = clientTo(SECRET)

        await expect(
            Effect.runPromise(client.echo({ text: 'hello' }))
        ).resolves.toEqual({ text: 'hello' })

        expect(presented.url).toBe('/mesh/ws')
        expect(presented.authorization).toBe(`Bearer ${SECRET}`)
        await link.closeAll()
    })

    it('refuses a credential that arrives in the query string instead of the header', async () => {
        const link = pooledLink<ClientContext>({
            target: 'server',
            maxConnections: 1,
            multiplex: 8,
            idleMs: 1_000,
            open: () =>
                Promise.resolve(
                    openWebSocketConnection({
                        url: `${origin}/mesh/ws?credential=${SECRET}`,
                        reconnectDelayMs: 10,
                    })
                ),
        })

        await expect(
            link.call(['echo'], { text: 'hello' }, { context: {} })
        ).rejects.toBeDefined()
        expect(gateway.size()).toBe(0)
        await link.closeAll()
    })

    it('answers a call over a real websocket, through a pooled link and an Effect client', async () => {
        const { link, client } = clientTo(SECRET)

        await expect(
            Effect.runPromise(client.echo({ text: 'hello' }))
        ).resolves.toEqual({ text: 'hello' })

        await link.closeAll()
    })

    it('streams over the same persistent connection', async () => {
        const { link } = clientTo(SECRET)

        const stream = (await link.call(
            ['count'],
            { to: 3 },
            { context: {} }
        )) as AsyncIterable<number>
        const received: number[] = []
        for await (const n of stream) {
            received.push(n)
        }

        expect(received).toEqual([1, 2, 3])
        await link.closeAll()
    })

    it('serves many calls on one connection', async () => {
        const { link, client } = clientTo(SECRET)

        await Promise.all(
            [1, 2, 3, 4].map((n) =>
                Effect.runPromise(client.echo({ text: String(n) }))
            )
        )

        expect(gateway.size()).toBe(1)
        await link.closeAll()
    })

    it('refuses a peer without the credential at the upgrade, before any connection exists', async () => {
        const { link, client } = clientTo('wrong')

        await expect(
            Effect.runPromise(client.echo({ text: 'hello' }))
        ).rejects.toBeDefined()

        expect(gateway.size()).toBe(0)
        await link.closeAll()
    })

    it('leaves an upgrade on another path alone', async () => {
        const { link, client } = clientTo(SECRET, '/elsewhere')

        const outcome = await Promise.race([
            Effect.runPromise(client.echo({ text: 'hello' })).then(
                () => 'answered'
            ),
            new Promise<string>((resolve) =>
                setTimeout(() => {
                    resolve('ignored')
                }, 300)
            ),
        ]).catch(() => 'ignored')

        expect(outcome).toBe('ignored')
        expect(gateway.size()).toBe(0)
        await link.closeAll()
    })

    it('drops a peer that stops answering pings', async () => {
        const { link, client } = clientTo(SECRET)
        await Effect.runPromise(client.echo({ text: 'hello' }))
        expect(gateway.size()).toBe(1)

        await link.closeAll()
        await new Promise((resolve) => setTimeout(resolve, 200))

        expect(gateway.size()).toBe(0)
    })

    describe('trust', () => {
        it('accepts an async verifier, so a service can ask its agent whether a peer is trusted', async () => {
            await gateway.close()
            gateway = attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: router as never,
                verify: (credential) =>
                    new Promise((resolve) =>
                        setTimeout(() => {
                            resolve(credential === 'asked-the-agent')
                        }, 10)
                    ),
                context: () => ({}),
            })

            const trusted = clientTo('asked-the-agent')
            const refused = clientTo('not-it')

            await expect(
                Effect.runPromise(trusted.client.echo({ text: 'hi' }))
            ).resolves.toEqual({ text: 'hi' })
            await expect(
                Effect.runPromise(refused.client.echo({ text: 'hi' }))
            ).rejects.toBeDefined()
            await Promise.all([
                trusted.link.closeAll(),
                refused.link.closeAll(),
            ])
        })

        it('refuses a peer when the verifier itself fails', async () => {
            await gateway.close()
            gateway = attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: router as never,
                verify: () => Promise.reject(new Error('the agent is down')),
                context: () => ({}),
            })
            const peer = clientTo(SECRET)

            await expect(
                Effect.runPromise(peer.client.echo({ text: 'hi' }))
            ).rejects.toBeDefined()
            await peer.link.closeAll()
        })

        it("serves a unix socket, where the file's permissions are the trust boundary and no credential is carried", async () => {
            const directory = mkdtempSync(join(tmpdir(), 'mesh-socket-'))
            const socketPath = join(directory, 'agent.sock')
            const local = createServer((_request, response) =>
                response.writeHead(404).end()
            )
            const localGateway = attachMeshWebSocket<ClientContext>({
                server: local,
                path: '/mesh/ws',
                router: router as never,
                verify: () => true,
                context: () => ({}),
            })
            await new Promise<void>((resolve) =>
                local.listen(socketPath, resolve)
            )
            const link = pooledLink<ClientContext>({
                target: socketPath,
                maxConnections: 1,
                multiplex: 4,
                idleMs: 1_000,
                open: () =>
                    Promise.resolve(
                        openWebSocketConnection({
                            url: 'ws://agent/mesh/ws',
                            socketPath,
                        })
                    ),
            })

            const answered = await Effect.runPromise(
                createMeshClient<RouterClient<typeof router>>(link).echo({
                    text: 'over a socket',
                })
            )

            expect(answered).toEqual({ text: 'over a socket' })
            await link.closeAll()
            await localGateway.close()
            await new Promise<void>((resolve) =>
                local.close(() => {
                    resolve()
                })
            )
            rmSync(directory, { recursive: true, force: true })
        })
    })

    describe('byte accounting', () => {
        it("counts the bytes both directions, which is what the agent's lease policy reads", async () => {
            await gateway.close()
            const seen: number[] = []
            gateway = attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: router as never,
                verify: (credential) => credential === SECRET,
                context: () => ({}),
                onBytes: (bytes) => seen.push(bytes),
            })
            const { link, client } = clientTo(SECRET)

            await expect(
                Effect.runPromise(
                    client.echo({ text: 'a payload long enough to matter' })
                )
            ).resolves.toEqual({
                text: 'a payload long enough to matter',
            })
            await link.closeAll()

            expect(seen.length).toBeGreaterThanOrEqual(2)
            expect(seen.every((bytes) => bytes > 0)).toBe(true)
            expect(
                seen.reduce((total, bytes) => total + bytes, 0)
            ).toBeGreaterThan(40)
        })
    })

    describe('caps', () => {
        it('stops accepting connections at maxConnections, and frees a slot when one leaves', async () => {
            await gateway.close()
            gateway = attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: router as never,
                verify: (credential) => credential === SECRET,
                context: () => ({}),
                maxConnections: 1,
            })
            const first = clientTo(SECRET)
            const second = clientTo(SECRET)

            await expect(
                Effect.runPromise(first.client.echo({ text: 'in' }))
            ).resolves.toEqual({ text: 'in' })
            // Same credential, and still refused: the cap is about this process's sockets, not about who the peer is.
            await expect(
                Effect.runPromise(second.client.echo({ text: 'in' }))
            ).rejects.toBeDefined()
            expect(gateway.size()).toBe(1)

            await first.link.closeAll()
            await vi.waitFor(() => {
                expect(gateway.size()).toBe(0)
            })
            await expect(
                Effect.runPromise(second.client.echo({ text: 'in again' }))
            ).resolves.toEqual({ text: 'in again' })
            await second.link.closeAll()
        })

        it('caps a frame at 1 MiB, so one payload cannot make this process buffer more', async () => {
            // The option is what `ws` enforces; asserted here because a real oversized frame is a socket teardown rather than a
            // call, and the teardown itself is the behaviour under test below.
            expect(MAX_FRAME_BYTES).toBe(1_048_576)

            const { link, client } = clientTo(SECRET)
            await expect(
                Effect.runPromise(client.echo({ text: 'x'.repeat(1_048_576) }))
            ).rejects.toBeDefined()
            await link.closeAll()
        })
    })

    describe('per-call context', () => {
        it("gives each call its own headers, so one connection carries many callers' credentials", async () => {
            await gateway.close()
            const seen: (string | string[] | undefined)[] = []
            gateway = attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: {
                    whoami: os.handler(
                        ({ context }) =>
                            (context as unknown as { cookie: string }).cookie
                    ),
                } as never,
                verify: () => true,
                context: (_upgrade, call) => {
                    seen.push(call.headers.cookie)
                    return { cookie: String(call.headers.cookie) }
                },
            })
            const link = pooledLink<ClientContext>({
                target: 'server',
                maxConnections: 1,
                multiplex: 8,
                idleMs: 1_000,
                open: () =>
                    Promise.resolve(
                        openWebSocketConnection({
                            url: `${origin}/mesh/ws`,
                            credential: 'x',
                            reconnectDelayMs: 10,
                        })
                    ),
            })

            const [alice, bob] = await Promise.all([
                link.call(['whoami'], undefined, {
                    context: { headers: { cookie: 'session=alice' } },
                }),
                link.call(['whoami'], undefined, {
                    context: { headers: { cookie: 'session=bob' } },
                }),
            ])

            expect([alice, bob]).toEqual(['session=alice', 'session=bob'])
            expect(gateway.size()).toBe(1)
            expect(seen.sort()).toEqual(['session=alice', 'session=bob'])
            await link.closeAll()
        })
    })

    describe('drain', () => {
        /** A promise the test releases: the "call that is still running" no scheduler can guess the end of. */
        const deferred = () => {
            let resolve!: () => void
            const promise = new Promise<void>((done) => {
                resolve = done
            })
            return { promise, resolve }
        }

        /** A gateway whose call answers only on release, and whose stream never ends. */
        const drainGateway = (release: Promise<void>): MeshWebSocket =>
            attachMeshWebSocket<ClientContext>({
                server,
                path: '/mesh/ws',
                router: {
                    hold: os.handler(async () => {
                        await release
                        return 'held'
                    }),
                    forever: os.handler(async function* () {
                        for (;;) {
                            yield 'tick'
                            await new Promise((resolve) =>
                                setTimeout(resolve, 5)
                            )
                        }
                    }),
                } as never,
                verify: (credential) => credential === SECRET,
                context: () => ({}),
            })

        it('waits for the call already open, then resolves, and the call is answered', async () => {
            await gateway.close()
            const release = deferred()
            gateway = drainGateway(release.promise)
            const { link } = clientTo(SECRET)
            const answer = link.call(['hold'], undefined, { context: {} })

            await vi.waitFor(() => {
                expect(gateway.inFlight()).toBe(1)
            })
            const drained = gateway.drain(1_000)
            let finished = false
            void drained.then(() => {
                finished = true
            })
            // A drain that returned here would have cut the call, which is the behaviour F-21 is about.
            await new Promise((resolve) => setTimeout(resolve, 20))
            expect(finished).toBe(false)

            release.resolve()
            await expect(drained).resolves.toBe(true)
            await expect(answer).resolves.toBe('held')
            expect(gateway.inFlight()).toBe(0)
            await link.closeAll()
        })

        it('force-closes at the deadline, so a stream that never ends cannot hold shutdown', async () => {
            await gateway.close()
            gateway = drainGateway(new Promise<void>(() => undefined))
            const { link } = clientTo(SECRET)
            const stream = (await link.call(['forever'], undefined, {
                context: {},
            })) as AsyncIterable<string>
            // One item in, none out: the call is still streaming, which is exactly what a drain must wait for.
            const first = await stream[Symbol.asyncIterator]().next()
            expect(first.done).toBe(false)
            expect(gateway.inFlight()).toBe(1)

            await expect(gateway.drain(50)).resolves.toBe(false)
            await gateway.close()
            await vi.waitFor(() => {
                expect(gateway.size()).toBe(0)
                expect(gateway.inFlight()).toBe(0)
            })
            await link.closeAll()
        })

        it('refuses a new connection while it drains, and keeps the one open', async () => {
            await gateway.close()
            const release = deferred()
            gateway = drainGateway(release.promise)
            const { link } = clientTo(SECRET)
            const held = link.call(['hold'], undefined, { context: {} })
            await vi.waitFor(() => {
                expect(gateway.inFlight()).toBe(1)
            })

            const drained = gateway.drain(1_000)
            const late = clientTo(SECRET)
            await expect(
                late.link.call(['hold'], undefined, { context: {} })
            ).rejects.toBeDefined()
            expect(gateway.size()).toBe(1)

            release.resolve()
            await expect(drained).resolves.toBe(true)
            await expect(held).resolves.toBe('held')
            await Promise.all([late.link.closeAll(), link.closeAll()])
        })
    })
})
