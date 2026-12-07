import { describe, expect, it, vi } from 'vitest'

import { providersContract } from '@deployer/fleet-contracts'

import { DnsProviderGateway } from './dns-provider.gateway'

type Forwarder = () => Readonly<Record<string, string>>

function client(overrides: Record<string, unknown> = {}) {
    const calls: Forwarder[] = []
    const clientForWithHeaders = vi.fn(
        (_name: string, _contract: unknown, headers: Forwarder): unknown => {
            calls.push(headers)
            return {
                dns: {
                    list: () => Promise.resolve({ providers: [] }),
                    cloudflare: {
                        listZones: () => Promise.resolve({ zones: [] }),
                        listRecords: () => Promise.resolve({ records: [] }),
                        createRecord: () =>
                            Promise.resolve({
                                id: 'r1',
                                name: 'app.example.com',
                                type: 'A',
                                content: '203.0.113.10',
                                ttl: 1,
                            }),
                        ...overrides,
                    },
                },
            }
        }
    )
    return { clientForWithHeaders, calls }
}

describe('DnsProviderGateway', () => {
    it('sends the caller credential on every fleet call and builds no anonymous client', async () => {
        const clients = client()
        const gateway = new DnsProviderGateway(clients as never)
        const auth = { cookie: 'better-auth.session_token=abc' }

        await gateway.listProviders(auth)
        await gateway.listZones('provider-1', auth)
        await gateway.listRecords('provider-1', 'zone-1', auth)
        await gateway.createRecord(
            'provider-1',
            'zone-1',
            { type: 'A', name: 'app', content: '203.0.113.10' },
            auth
        )
        await gateway.findZoneName('provider-1', 'zone-1', auth)

        expect(clients.clientForWithHeaders).toHaveBeenCalledTimes(5)
        for (const call of clients.clientForWithHeaders.mock.calls)
            expect(call[0]).toBe('fleet')
        for (const call of clients.clientForWithHeaders.mock.calls)
            expect(call[1]).toBe(providersContract)
        for (const headers of clients.calls) expect(headers()).toEqual(auth)
    })

    it('forwards an api-key caller just the same', async () => {
        const clients = client()
        const gateway = new DnsProviderGateway(clients as never)

        await gateway.listProviders({ 'x-api-key': 'dk_live_1' })

        expect(clients.calls[0]?.()).toEqual({ 'x-api-key': 'dk_live_1' })
    })
})
