import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { IdentitySsoService } from './identity-sso.service'

function makeService() {
    const scimGroups = {
        list: vi.fn(() =>
            Effect.succeed({
                items: [
                    {
                        id: 'g1',
                        organizationId: 'org-1',
                        displayName: 'Admins',
                        externalId: null,
                        role: 'admin',
                        memberCount: 2,
                        createdAt: new Date('2026-01-01T00:00:00Z'),
                        updatedAt: new Date('2026-01-01T00:00:00Z'),
                    },
                ],
            })
        ),
        setRole: vi.fn(() =>
            Effect.succeed({
                id: 'g1',
                organizationId: 'org-1',
                displayName: 'Admins',
                externalId: null,
                role: 'viewer',
                memberCount: 2,
                createdAt: new Date('2026-01-01T00:00:00Z'),
                updatedAt: new Date('2026-01-01T00:00:00Z'),
            })
        ),
    }
    const scimTokens = {
        create: vi.fn(() =>
            Effect.succeed({
                token: 'scim_raw',
                item: {
                    id: 't1',
                    name: 'Okta',
                    organizationId: 'org-1',
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                    lastUsedAt: null,
                    revokedAt: null,
                    active: true,
                },
            })
        ),
    }
    const ports = {
        effect: {
            sso: {
                scimGroups,
                scimTokens,
            },
        },
    }
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.provideService(
            effect as Effect.Effect<A, E, IdentityReadsPort>,
            IdentityReadsPort,
            ports as unknown as IdentityReadsPort['Service']
        )
    return { scimGroups, scimTokens, provide }
}

describe('IdentitySsoService SCIM admin surface', () => {
    it('forwards scimGroups.list without a filter', async () => {
        const { scimGroups, provide } = makeService()
        const service = new IdentitySsoService.live()
        const result = await Effect.runPromise(
            provide(service.listScimGroups())
        )
        expect(scimGroups.list).toHaveBeenCalledWith({ query: {} })
        expect(result.items[0]?.organizationId).toBe('org-1')
    })

    it('forwards the organization filter and setRole params/body', async () => {
        const { scimGroups, provide } = makeService()
        const service = new IdentitySsoService.live()
        await Effect.runPromise(provide(service.listScimGroups('org-1')))
        expect(scimGroups.list).toHaveBeenCalledWith({
            query: { organizationId: 'org-1' },
        })
        const updated = await Effect.runPromise(
            provide(service.setScimGroupRole('g1', 'viewer'))
        )
        expect(scimGroups.setRole).toHaveBeenCalledWith({
            params: { id: 'g1' },
            body: { role: 'viewer' },
        })
        expect(updated.role).toBe('viewer')
    })

    it('forwards the optional token organizationId', async () => {
        const { scimTokens, provide } = makeService()
        const service = new IdentitySsoService.live()
        await Effect.runPromise(
            provide(service.createScimToken('Okta', 'org-1'))
        )
        expect(scimTokens.create).toHaveBeenCalledWith({
            name: 'Okta',
            organizationId: 'org-1',
        })
        await Effect.runPromise(provide(service.createScimToken('Global')))
        expect(scimTokens.create).toHaveBeenLastCalledWith({ name: 'Global' })
    })
})
