import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { cloudflareProviderContract } from '@deployer/fleet-contracts'

import { NetworkClientsPort } from './network.clients.port'
import { NetworkReadService } from './services/network-read.service'

function readService(cloudflare: object) {
    const bindEffect = vi.fn((_service: string, contract: object): unknown => {
        if (contract === cloudflareProviderContract) return cloudflare
        throw new Error('Unexpected contract in the network read spec')
    })
    return provideTo(new NetworkReadService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(NetworkClientsPort, { bindEffect } as never)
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
