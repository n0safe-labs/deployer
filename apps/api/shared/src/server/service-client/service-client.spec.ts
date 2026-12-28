import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import { apiServiceUrl } from '@deployer/env'

const contract = {
    ping: oc
        .meta(openapi({ method: 'GET', path: '/ping' }))
        .output(z.object({ ok: z.boolean() })),
}

type EffectPingClient = { ping: () => Effect.Effect<unknown, unknown> }

/** The module reads where the agent's socket is when it loads, so each case loads a fresh copy under its own environment. */
async function load(socket: string | undefined, relay = false) {
    vi.resetModules()
    if (socket === undefined) delete process.env.NODE_AGENT_SOCKET
    else process.env.NODE_AGENT_SOCKET = socket
    if (relay) process.env.MESH_SERVICE_RELAY = 'on'
    else delete process.env.MESH_SERVICE_RELAY
    return import('./service-client')
}

// Each case re-imports the module from cold (`vi.resetModules()`), and the first transform of its import graph can exceed
// the default 5 s on a loaded machine: that is the cost of the fixture, not a failure of the client. The graph reaches the
// auth and identity contracts, so the cold pass has been measured at over 30 s; the calls themselves are milliseconds.
vi.setConfig({ testTimeout: 120_000 })

describe('ServiceClientRegistry', () => {
    let directory: string
    const fetchSpy = vi.fn()
    const targetOf = (index: number): string => {
        const target = fetchSpy.mock.calls[index]?.[0] as
            | Request
            | URL
            | string
            | undefined
        return typeof target === 'object' && target !== null && 'url' in target
            ? target.url
            : String(target)
    }
    const headerOf = (index: number, name: string): string | null => {
        const [, init] = fetchSpy.mock.calls[index] as [string, RequestInit]
        return new Headers(init.headers).get(name)
    }

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'service-client-'))
        fetchSpy.mockReset().mockImplementation(async () =>
            new Response(JSON.stringify({ ok: true }), {
                headers: { 'content-type': 'application/json' },
            })
        )
        vi.stubGlobal('fetch', fetchSpy)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        delete process.env.NODE_AGENT_SOCKET
        delete process.env.MESH_SERVICE_RELAY
        rmSync(directory, { recursive: true, force: true })
    })

    it("calls the service's own HTTP surface through apiServiceUrl when the node has no agent, as a node does alone", async () => {
        const { ServiceClientRegistry } = await load(
            join(directory, 'no-such-agent.sock')
        )

        const client = new ServiceClientRegistry().bindEffect(
            'project',
            contract as never
        ) as unknown as EffectPingClient
        await Effect.runPromise(client.ping())

        expect(fetchSpy).toHaveBeenCalledTimes(1)
        expect(targetOf(0)).toContain(apiServiceUrl('project'))
        expect(targetOf(0)).toContain('/ping')
    })

    it("sends the call to the agent and never to the service's HTTP surface when the node has one", async () => {
        const socket = join(directory, 'agent.sock')
        writeFileSync(socket, '')
        const { ServiceClientRegistry } = await load(socket, true)

        const client = new ServiceClientRegistry().bindEffect(
            'project',
            contract as never
        ) as unknown as EffectPingClient
        // Nothing listens on the socket, so the call fails; what matters is where it tried to go.
        await expect(Effect.runPromise(client.ping())).rejects.toBeDefined()

        expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('builds one lazy, cached Effect client per service and contract', async () => {
        const { ServiceClientRegistry } = await load(
            join(directory, 'no-such-agent.sock')
        )
        const clients = new ServiceClientRegistry()
        const client = clients.bindEffect('project', contract as never)

        expect(fetchSpy).not.toHaveBeenCalled()
        expect(clients.bindEffect('project', contract as never)).toBe(client)
        expect(clients.bindEffect('fleet', contract as never)).not.toBe(client)

        await Effect.runPromise(
            (client as unknown as EffectPingClient).ping()
        )
        expect(fetchSpy).toHaveBeenCalledTimes(1)
    })

    it('carries the system-actor claim on a fresh, non-cached Effect client merged over base headers', async () => {
        const { ServiceClientRegistry } = await load(
            join(directory, 'no-such-agent.sock')
        )
        const clients = new ServiceClientRegistry({
            headers: () => ({ cookie: 'base=1' }),
        })
        const firstClient = clients.systemActorEffectFor(
            'project',
            contract as never,
            'claim-1'
        )
        const first = firstClient as unknown as EffectPingClient
        const second = clients.systemActorEffectFor(
            'project',
            contract as never,
            'claim-2'
        ) as unknown as EffectPingClient

        expect(
            clients.systemActorEffectFor(
                'project',
                contract as never,
                'claim-1'
            )
        ).not.toBe(firstClient)

        await Effect.runPromise(first.ping())
        await Effect.runPromise(second.ping())

        expect(headerOf(0, 'x-deployer-system-actor')).toBe('claim-1')
        expect(headerOf(1, 'x-deployer-system-actor')).toBe('claim-2')
        expect(headerOf(0, 'cookie')).toBe('base=1')
        expect(headerOf(1, 'cookie')).toBe('base=1')
    })

    it('builds a fresh Effect client per bindEffectWithHeaders call, reads headers per call and merges base headers', async () => {
        const { ServiceClientRegistry } = await load(
            join(directory, 'no-such-agent.sock')
        )
        const clients = new ServiceClientRegistry({
            headers: () => ({ 'x-base': 'base-value' }),
        })
        let cookie = 'session=first'
        const headers = () => ({
            cookie,
            'x-actor-claim': 'claim-1',
        })
        const client = clients.bindEffectWithHeaders(
            'project',
            contract as never,
            headers
        ) as unknown as EffectPingClient

        await Effect.runPromise(client.ping())
        cookie = 'session=second'
        await Effect.runPromise(client.ping())

        expect(headerOf(0, 'cookie')).toBe('session=first')
        expect(headerOf(1, 'cookie')).toBe('session=second')
        expect(headerOf(0, 'x-actor-claim')).toBe('claim-1')
        expect(headerOf(0, 'x-base')).toBe('base-value')
        expect(
            clients.bindEffectWithHeaders(
                'project',
                contract as never,
                headers
            )
        ).not.toBe(client)
    })

    it('provides the shared registry and ServiceClients tag globally, with overrides merged over tier defaults', async () => {
        const { ServiceClientModule, ServiceClientRegistry, ServiceClients } =
            await load(join(directory, 'no-such-agent.sock'))
        const { Test } = await import('@nestjs/testing')

        const dynamicModule = ServiceClientModule.forRoot({
            resolveOrigin: () => 'http://override.test',
        })
        expect(dynamicModule.global).toBe(true)

        const moduleRef = await Test.createTestingModule({
            imports: [dynamicModule],
        }).compile()
        try {
            const registry = moduleRef.get(ServiceClientRegistry)
            expect(registry).toBeInstanceOf(ServiceClientRegistry)
            expect(moduleRef.get(ServiceClients)).toBe(registry)

            const client = registry.bindEffect(
                'project',
                contract as never
            ) as unknown as EffectPingClient
            await Effect.runPromise(client.ping())
            expect(targetOf(0)).toContain('http://override.test/ping')
        } finally {
            await moduleRef.close()
        }
    })
})
