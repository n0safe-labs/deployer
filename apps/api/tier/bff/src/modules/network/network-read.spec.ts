import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { cloudflareProviderContract } from '@deployer/fleet-contracts'
import { dockerContract } from '@deployer/runtime-contracts'

import { NetworkClientsPort } from './network.clients.port'
import { NetworkReadService } from './services/network-read.service'

function readService(cloudflare: object, runtime?: object) {
    const effectFor = vi.fn((_service: string, contract: object): unknown => {
        if (contract === cloudflareProviderContract) return cloudflare
        if (contract === dockerContract) return runtime
        throw new Error('Unexpected contract in the network read spec')
    })
    return provideTo(new NetworkReadService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(NetworkClientsPort, { effectFor } as never)
        )
    )
}

const zone = (name: string) => ({
    id: `zone-${name}`,
    name,
    status: 'active',
    nameServers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
})

describe('NetworkReadService.dnsZones', () => {
    it('reports every zone and a total that matches them', async () => {
        const listZones = vi.fn(() =>
            Effect.succeed({
                zones: [zone('example.com'), zone('example.org')],
                error: null,
            })
        )
        const service = readService({ listZones })

        const answer = await Effect.runPromise(
            service.dnsZones({ providerId: 'acc-1' })
        )

        expect(answer.zones).toHaveLength(2)
        expect(answer.total).toBe(2)
        expect(answer.zones.map((entry) => entry.name)).toEqual([
            'example.com',
            'example.org',
        ])
        expect(answer.notChecked).toEqual([])
        expect(answer.detail).toBeNull()
    })

    it('reports zero with no zones and names what the provider said', async () => {
        const service = readService({
            listZones: vi.fn(() =>
                Effect.succeed({
                    zones: [],
                    error: 'token is not allowed to list zones',
                })
            ),
        })

        const answer = await Effect.runPromise(
            service.dnsZones({ providerId: 'acc-1' })
        )

        expect(answer.zones).toEqual([])
        expect(answer.total).toBe(0)
        expect(answer.notChecked).toEqual(['zones'])
        expect(answer.detail).toBe('token is not allowed to list zones')
    })
})

describe('NetworkReadService.tunnelDetail', () => {
    it('forwards the provider tunnel detail and maps it to the screen shape', async () => {
        const getTunnel = vi.fn(() =>
            Effect.succeed({
                tunnel: {
                    id: 't1',
                    name: 'edge',
                    status: 'healthy' as const,
                    tunType: 'cfd_tunnel',
                    createdAt: '2026-12-15T09:00:00.000Z',
                    connections: [
                        {
                            id: 'c1',
                            clientId: 'client-1',
                            coloName: 'AMS',
                            clientVersion: '2026.1',
                            isPendingReconnect: false,
                            openedAt: '2026-12-15T10:00:00.000Z',
                            originIp: '203.0.113.4',
                        },
                    ],
                },
                routes: [
                    {
                        hostname: 'app.example.com',
                        path: null,
                        service: 'http://web:3000',
                    },
                ],
                routesError: null,
                health: {
                    status: 'healthy' as const,
                    checkedAt: '2026-12-15T10:01:00.000Z',
                    connections: 1,
                    error: null,
                },
                traffic: { available: false as const, detail: 'No counters' },
                notChecked: ['traffic' as const],
                error: null,
            })
        )
        const service = readService({ getTunnel })
        const detail = await Effect.runPromise(
            service.tunnelDetail({
                providerId: 'p1',
                tunnelId: 't1',
            })
        )
        expect(getTunnel).toHaveBeenCalledWith({
            params: { providerId: 'p1', id: 't1' },
        })
        expect(detail.tunnel?.name).toBe('edge')
        expect(detail.connectors[0]?.clientId).toBe('client-1')
        expect(detail.routes[0]).toEqual({
            hostname: 'app.example.com',
            path: null,
            service: 'http://web:3000',
        })
        expect(detail.notChecked).toEqual(['traffic'])
    })
})

describe('NetworkReadService.dockerNetworks', () => {
    it('maps runtime networks and reports a failed runtime read as not checked', async () => {
        const list = vi.fn(() =>
            Effect.succeed({
                data: [
                    {
                        id: 'net-1',
                        name: 'app-net',
                        driver: 'bridge',
                        scope: 'local',
                        internal: false,
                        attachable: true,
                        subnet: null,
                        gateway: null,
                        containerIds: [],
                        createdAt: '2026-12-15T10:00:00.000Z',
                    },
                ],
                meta: { total: 1 },
            })
        )
        const service = readService({}, { networks: { list } })
        const listed = await Effect.runPromise(service.dockerNetworks())
        expect(listed.networks).toEqual([
            expect.objectContaining({ id: 'net-1', name: 'app-net' }),
        ])
        expect(listed.total).toBe(1)
        expect(listed.notChecked).toEqual([])

        const failed = readService(
            {},
            { networks: { list: vi.fn(() => Effect.fail(new Error('down'))) } }
        )
        const degraded = await Effect.runPromise(failed.dockerNetworks())
        expect(degraded.networks).toEqual([])
        expect(degraded.notChecked).toEqual(['dockerNetworks'])
        expect(degraded.detail).toContain('down')
    })
})
