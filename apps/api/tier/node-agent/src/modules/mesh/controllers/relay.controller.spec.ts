import '@orpc/effect/extensions/effect'

import { type ClientContext, ORPCError } from '@orpc/client'
import { RPCLink } from '@orpc/client/message-port'
import { onError } from '@orpc/server'
import { RPCHandler } from '@orpc/server/message-port'
import { describe, expect, it, vi } from 'vitest'

import { grantFollowingLink, relayLink } from '@deployer/mesh-client'
import { effectContext } from '@deployer/nest-effect/testing'
import { redirectTo } from '@deployer/node-agent-contracts'

import { meshFixture, replicaRecord } from '../testing/mesh.fixtures'

import { headerOf, RelayController } from './relay.controller'

/**
 * The relay over real oRPC RPC peers (in-memory ports instead of sockets): the caller's `relayLink` talks to the
 * procedures class exactly as a service talks to its local agent, so what the contract's event sequence does on the wire is
 * what is asserted here, not what the types promise.
 */
const runtime = (replicaId: string, nodeId: string, overrides = {}) =>
    replicaRecord({ service: 'runtime', replicaId, nodeId, ...overrides })

async function* streamOf<T>(...values: T[]): AsyncGenerator<T> {
    for (const value of values) {
        await Promise.resolve()
        yield value
    }
}

function agentFor(
    mesh: ReturnType<typeof meshFixture>,
    door?: 'service' | 'admin' | 'peer'
) {
    const { port1, port2 } = new MessageChannel()
    const procedures = new RelayController()
    new RPCHandler(
        { relay: { call: procedures.call() } },
        {
            interceptors: [
                onError((error) => {
                    console.error('SERVER', error)
                }),
            ],
        }
    ).upgrade(port1, {
        // The host fills `request` and `auth`; the relay reads neither, so the test supplies only what it uses.
        // `door`/`nodeDoor` are what the transport stamps on a real call's context; omitted, the context is the
        // door-less shape the existing harnesses have always passed, and the guard lets it through.
        context: {
            ...effectContext(mesh.context),
            ...(door === undefined ? {} : { door, nodeDoor: door !== 'peer' }),
        } as never,
    })
    port1.start()
    port2.start()
    return new RPCLink<ClientContext>({ port: port2 })
}

const target = { service: 'runtime' }

describe('RelayController over the wire', () => {
    it("answers a unary call with the replica's value", async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({ agent: agentFor(mesh), target })

        await expect(
            link.call(['logs', 'list'], { id: 1 }, { context: {} })
        ).resolves.toEqual({ lines: 3 })
        // The forward carries the CALL's trace context: hop N is a child of hop N-1.
        // Before `headerOf`, `headers.get` threw on Node's plain-object headers, so the
        // header was silently dropped (and every relayed call 500'd in production).
        const [method, args, callOptions] = replica.call.mock.calls[0] as [
            string[],
            unknown,
            { context: { headers: Record<string, string> } },
        ]
        expect(method).toEqual(['logs', 'list'])
        expect(args).toEqual({ id: 1 })
        expect(callOptions.context.headers.traceparent).toMatch(
            /^00-[0-9a-f]{32}-/
        )
    })

    it("streams a replica's stream element by element", async () => {
        const mesh = meshFixture({
            replicas: {
                'runtime-1': {
                    call: () => Promise.resolve(streamOf('a', 'b', 'c')),
                },
            },
        })
        await mesh.seed(runtime('runtime-1', 'A'))

        const stream = (await relayLink({ agent: agentFor(mesh), target }).call(
            ['logs', 'stream'],
            {},
            { context: {} }
        )) as AsyncIterable<string>
        const received: string[] = []
        for await (const item of stream) {
            received.push(item)
        }

        expect(received).toEqual(['a', 'b', 'c'])
    })

    it('answers a redirect itself, so the caller only sees the final value', async () => {
        const first = {
            call: vi
                .fn()
                .mockRejectedValue(redirectTo('runtime-3', 'holds stream-1')),
        }
        const owner = { call: vi.fn().mockResolvedValue('served by runtime-3') }
        const mesh = meshFixture({
            replicas: { 'runtime-1': first, 'runtime-3': owner },
        })
        await mesh.seed(runtime('runtime-1', 'A'), runtime('runtime-3', 'C'))

        const link = relayLink({
            agent: agentFor(mesh),
            target: { ...target, key: 'stream-1' },
        })

        await expect(
            link.call(['logs', 'list'], {}, { context: {} })
        ).resolves.toBe('served by runtime-3')
    })

    it("carries the target's own error to the caller with its code", async () => {
        const mesh = meshFixture({
            replicas: {
                'runtime-1': {
                    call: () =>
                        Promise.reject(
                            new ORPCError('NOT_FOUND', {
                                message: 'no such stream',
                            })
                        ),
                },
            },
        })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({ agent: agentFor(mesh), target })

        await expect(
            link.call(['logs', 'list'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it("hands a heavy call a grant that the caller's follower replays on the replica", async () => {
        const replica = {
            call: vi.fn().mockResolvedValue('from replica, directly'),
        }
        const mesh = meshFixture({ now: 1_000 })
        await mesh.seed(
            runtime('runtime-2', 'B', { address: 'ws://10.0.0.2:3105' })
        )
        const direct = vi.fn(() => replica)

        const link = grantFollowingLink({
            agent: relayLink({
                agent: agentFor(mesh),
                target: { ...target, key: 'stream-1', heavy: true },
            }),
            direct,
            now: () => 1_000,
        })

        await expect(
            link.call(['logs', 'stream'], {}, { context: {} })
        ).resolves.toBe('from replica, directly')
        expect(direct).toHaveBeenCalledWith(
            expect.objectContaining({
                replicaId: 'runtime-2',
                address: 'ws://10.0.0.2:3105',
            })
        )
    })

    it('refuses to relay a roster call made on the service door', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'service'),
            target,
        })

        await expect(
            link.call(['roster', 'setting'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('refuses to relay a node call made on the service door', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'service'),
            target,
        })

        await expect(
            link.call(['node', 'state'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('refuses a contract-id-prefixed roster call made on the service door', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'service'),
            target,
        })

        // Production service-link calls prefix the path with the target
        // contract's 8-hex id; the guard must look past that prefix.
        await expect(
            link.call(['a1b2c3d4', 'roster', 'credential'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('still relays an ordinary call made on the service door', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'service'),
            target,
        })

        await expect(
            link.call(['logs', 'list'], { id: 1 }, { context: {} })
        ).resolves.toEqual({ lines: 3 })
    })

    it('refuses a node or roster call made on the peer door too', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'peer'),
            target,
        })

        await expect(
            link.call(['roster', 'credential'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            link.call(['a1b2c3d4', 'node', 'state'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('refuses nested relay calls and contract-id-prefixed relay calls on non-admin doors', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        for (const door of ['service', 'peer'] as const) {
            const link = relayLink({ agent: agentFor(mesh, door), target })
            await expect(
                link.call(['relay', 'call'], {}, { context: {} })
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                link.call(['a1b2c3d4', 'relay', 'call'], {}, { context: {} })
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                link.call(
                    ['a1b2c3d4', 'roster', 'credential'],
                    {},
                    {
                        context: {},
                    }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('refuses directory and access control-plane relays on the service door', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))
        const link = relayLink({ agent: agentFor(mesh, 'service'), target })

        await expect(
            link.call(['directory', 'register'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            link.call(['access', 'verify'], {}, { context: {} })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(replica.call).not.toHaveBeenCalled()
    })

    it('keeps the runtime mesh.node router reachable through the service door relay', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ data: [] }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({ agent: agentFor(mesh, 'service'), target })

        await expect(
            link.call(
                ['mesh', 'node', 'containers', 'list'],
                {},
                { context: {} }
            )
        ).resolves.toEqual({ data: [] })
        expect(replica.call).toHaveBeenCalledWith(
            ['mesh', 'node', 'containers', 'list'],
            {},
            expect.anything()
        )
    })

    it('relays a roster call made on the admin door: the guard is the service door only', async () => {
        const replica = { call: vi.fn().mockResolvedValue({ lines: 3 }) }
        const mesh = meshFixture({ replicas: { 'runtime-1': replica } })
        await mesh.seed(runtime('runtime-1', 'A'))

        const link = relayLink({
            agent: agentFor(mesh, 'admin'),
            target,
        })

        await expect(
            link.call(['roster', 'setting'], {}, { context: {} })
        ).resolves.toEqual({ lines: 3 })
        expect(replica.call).toHaveBeenCalled()
    })
})

describe('headerOf', () => {
    it('reads a web Headers instance', () => {
        const request = { headers: new Headers({ traceparent: 'w3c' }) }
        expect(headerOf(request, 'traceparent')).toBe('w3c')
    })

    it('reads Node IncomingHttpHeaders (a plain object) — the shape that used to throw', () => {
        const request = { headers: { traceparent: 'node-value' } }
        expect(headerOf(request, 'traceparent')).toBe('node-value')
    })

    it('takes the first value when Node repeats a header', () => {
        const request = { headers: { traceparent: ['first', 'second'] } }
        expect(headerOf(request, 'traceparent')).toBe('first')
    })

    it('answers undefined for a missing header or no request at all', () => {
        expect(headerOf({ headers: {} }, 'traceparent')).toBeUndefined()
        expect(
            headerOf({ headers: new Headers() }, 'traceparent')
        ).toBeUndefined()
        expect(headerOf(undefined, 'traceparent')).toBeUndefined()
    })
})
