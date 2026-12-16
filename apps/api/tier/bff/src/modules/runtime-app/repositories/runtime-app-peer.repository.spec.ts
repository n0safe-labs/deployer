import { describe, expect, it } from 'vitest'

import type { RuntimeAppPeerGrantRow } from '@deployer/schema/global/runtime/runtime-app-peer'

import { toRuntimeAppPeerGrantRecord } from './runtime-app-peer.repository'

describe('runtime-app peer repository mapping', () => {
    it('maps a persisted grant row into the wire record with ISO timestamps', () => {
        const row: RuntimeAppPeerGrantRow = {
            id: '11111111-1111-4111-8111-111111111111',
            organizationId: 'org-1',
            projectId: null,
            environmentId: null,
            sourceServiceId: '22222222-2222-4222-8222-222222222222',
            targetServiceId: '33333333-3333-4333-8333-333333333333',
            allowedScopes: ['peer.read'],
            allowedAudiences: ['peer'],
            status: 'active',
            enabled: true,
            expiresAt: new Date('2026-12-17T00:00:00.000Z'),
            createdBy: 'user-1',
            reason: 'test',
            revision: 2,
            createdAt: new Date('2026-12-16T00:00:00.000Z'),
            updatedAt: new Date('2026-12-16T01:00:00.000Z'),
        }
        expect(toRuntimeAppPeerGrantRecord(row)).toEqual({
            id: row.id,
            organizationId: 'org-1',
            projectId: null,
            environmentId: null,
            sourceServiceId: row.sourceServiceId,
            targetServiceId: row.targetServiceId,
            allowedScopes: ['peer.read'],
            allowedAudiences: ['peer'],
            status: 'active',
            enabled: true,
            expiresAt: '2026-12-17T00:00:00.000Z',
            createdBy: 'user-1',
            reason: 'test',
            revision: 2,
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T01:00:00.000Z',
        })
    })
})
