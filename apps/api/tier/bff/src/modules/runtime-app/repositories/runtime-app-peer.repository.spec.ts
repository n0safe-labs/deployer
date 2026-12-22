import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import type {
    RuntimeAppPeerGrantRow,
    RuntimeAppPeerKeyRow,
} from '@deployer/schema/global/runtime/runtime-app-peer'

import {
    peerKeyOverlapUpdate,
    peerKeyOverlapWhere,
    toRuntimeAppPeerGrantRecord,
    toRuntimeAppPeerKeyRecord,
} from './runtime-app-peer.repository'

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

    it('maps a peer key row without ever returning the key hash', () => {
        const row: RuntimeAppPeerKeyRow = {
            id: '11111111-1111-4111-8111-111111111112',
            organizationId: 'org-1',
            grantId: '11111111-1111-4111-8111-111111111111',
            sourceServiceId: '22222222-2222-4222-8222-222222222222',
            targetServiceId: '33333333-3333-4333-8333-333333333333',
            keyId: 'pk_abc',
            keyHash: 'a'.repeat(64),
            algorithm: 'hmac-sha256',
            status: 'active',
            generation: 2,
            notBefore: new Date('2026-12-16T00:00:00.000Z'),
            expiresAt: new Date('2026-12-16T00:05:00.000Z'),
            metadata: { rotatedBy: 'user-1' },
            createdAt: new Date('2026-12-16T00:00:00.000Z'),
            updatedAt: new Date('2026-12-16T00:00:00.000Z'),
        }
        const view = toRuntimeAppPeerKeyRecord(row)
        expect(view).toEqual({
            id: row.id,
            organizationId: 'org-1',
            grantId: row.grantId,
            sourceServiceId: row.sourceServiceId,
            targetServiceId: row.targetServiceId,
            keyId: 'pk_abc',
            algorithm: 'hmac-sha256',
            status: 'active',
            generation: 2,
            notBefore: '2026-12-16T00:00:00.000Z',
            expiresAt: '2026-12-16T00:05:00.000Z',
            metadata: { rotatedBy: 'user-1' },
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:00.000Z',
        })
        expect(view).not.toHaveProperty('keyHash')
        expect(JSON.stringify(view)).not.toContain('a'.repeat(64))
    })

    it('retires previous active keys when overlap is zero and expires them otherwise', () => {
        const now = new Date('2026-12-16T00:00:00.000Z')
        expect(peerKeyOverlapUpdate(now, 0)).toEqual({
            status: 'retired',
            expiresAt: now,
            updatedAt: now,
        })
        expect(peerKeyOverlapUpdate(now, 300)).toEqual({
            expiresAt: new Date(now.getTime() + 300_000),
            updatedAt: now,
        })
    })

    it('only selects unexpired active keys for the overlap update', () => {
        const now = new Date('2026-12-16T00:00:00.000Z')
        const compiled = new PgDialect().sqlToQuery(
            peerKeyOverlapWhere(now) as never
        )
        expect(compiled.sql).toContain(`"runtime_app_peer_keys"."status" = $1`)
        expect(compiled.sql).toMatch(
            /"runtime_app_peer_keys"\."expires_at" is null.* or .*"runtime_app_peer_keys"\."expires_at" > \$2/
        )
        expect(compiled.params).toEqual(['active', now.toISOString()])
    })
})
