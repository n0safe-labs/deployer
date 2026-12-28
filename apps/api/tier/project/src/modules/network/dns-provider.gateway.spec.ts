import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { providersContract } from '@deployer/fleet-contracts'

import { DnsProviderGateway } from './dns-provider.gateway'

type Forwarder = () => Readonly<Record<string, string>>

function client(overrides: Record<string, unknown> = {}) {
    const calls: Forwarder[] = []
    const bindEffectWithHeaders = vi.fn(
        (_name: string, _contract: unknown, headers: Forwarder): unknown => {
            calls.push(headers)
            return {
                dns: {
                    list: () => Effect.succeed({ providers: [] }),
                    cloudflare: {
                        listZones: () => Effect.succeed({ zones: [] }),
                        listRecords: () => Effect.succeed({ records: [] }),
                        createRecord: () =>
                            Effect.succeed({
                                id: 'r1',
                                name: 'app.example.com',
                                type: 'A',
                                content: '203.0.113.10',
                                ttl: 1,
                            }),
                        deleteRecord: () => Effect.succeed({}),
                        ...overrides,
                    },
                },
            }
        }
    )
    return { bindEffectWithHeaders, calls }
}

describe('DnsProviderGateway', () => {
    it('sends the caller credential on every fleet call and builds no anonymous client', async () => {
        const clients = client()
        const gateway = new DnsProviderGateway(clients as never)
        const auth = { cookie: 'better-auth.session_token=abc' }

        await Effect.runPromise(gateway.listProviders(auth))
        await Effect.runPromise(gateway.listZones('provider-1', auth))
        await Effect.runPromise(
            gateway.listRecords('provider-1', 'zone-1', auth)
        )
        await Effect.runPromise(
            gateway.createRecord(
                'provider-1',
                'zone-1',
                { type: 'A', name: 'app', content: '203.0.113.10' },
                auth
            )
        )
        await Effect.runPromise(
            gateway.findZoneName('provider-1', 'zone-1', auth)
        )

        expect(clients.bindEffectWithHeaders).toHaveBeenCalledTimes(5)
        for (const call of clients.bindEffectWithHeaders.mock.calls)
            expect(call[0]).toBe('fleet')
        for (const call of clients.bindEffectWithHeaders.mock.calls)
            expect(call[1]).toBe(providersContract)
        for (const headers of clients.calls) expect(headers()).toEqual(auth)
    })

    it('forwards an api-key caller just the same', async () => {
        const clients = client()
        const gateway = new DnsProviderGateway(clients as never)

        await Effect.runPromise(
            gateway.listProviders({ 'x-api-key': 'dk_live_1' })
        )

        expect(clients.calls[0]?.()).toEqual({ 'x-api-key': 'dk_live_1' })
    })
})
