import { describe, expect, it } from 'vitest'

import { toAppInstance } from './mappers'

describe('toAppInstance lifecycle fields', () => {
    it('keeps the legacy fields untouched and adds expiry, revocation, generation and claims when present', () => {
        const view = toAppInstance({
            id: 'instance-1',
            label: 'Web app',
            kind: 'external',
            status: 'active',
            lastSeenAt: new Date('2026-12-16T00:00:00.000Z'),
            createdAt: new Date('2026-12-15T00:00:00.000Z'),
            expiresAt: new Date('2027-01-15T00:00:00.000Z'),
            revokedAt: null,
            tokenGeneration: 3,
            claims: {
                kind: 'app_instance',
                scopes: ['app-instance:heartbeat'],
            },
        })
        expect(view).toEqual({
            id: 'instance-1',
            label: 'Web app',
            kind: 'external',
            status: 'active',
            lastSeenAt: '2026-12-16T00:00:00.000Z',
            createdAt: '2026-12-15T00:00:00.000Z',
            expiresAt: '2027-01-15T00:00:00.000Z',
            revokedAt: null,
            tokenGeneration: 3,
            claims: {
                kind: 'app_instance',
                scopes: ['app-instance:heartbeat'],
            },
        })
        expect(JSON.stringify(view)).not.toContain('tokenHash')
    })

    it('omits optional lifecycle keys for an older fleet answer', () => {
        const view = toAppInstance({
            id: 'instance-1',
            label: 'Web app',
            kind: 'external',
            status: 'active',
            lastSeenAt: '2026-12-16T00:00:00.000Z',
            createdAt: '2026-12-15T00:00:00.000Z',
        })
        expect(Object.keys(view).sort()).toEqual([
            'createdAt',
            'id',
            'kind',
            'label',
            'lastSeenAt',
            'status',
        ])
    })
})
