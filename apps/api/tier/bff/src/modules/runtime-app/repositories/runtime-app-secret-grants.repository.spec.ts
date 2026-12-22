import { describe, expect, it } from 'vitest'

import type { RuntimeAppSecretGrantRow } from '@deployer/schema/global/runtime/runtime-app-secrets'

import {
    decodeSecretGrantCursor,
    encodeSecretGrantCursor,
    toRuntimeAppSecretGrantRecord,
} from './runtime-app-secret-grants.repository'

describe('runtime-app secret grants repository helpers', () => {
    it('maps a persisted grant row into the wire record with ISO dates', () => {
        const row: RuntimeAppSecretGrantRow = {
            id: '11111111-1111-4111-8111-111111111111',
            organizationId: 'org-1',
            projectId: null,
            environmentId: null,
            serviceId: null,
            deploymentId: 'dep-1',
            secretRef: 'app-secret:API_KEY',
            pathPrefix: null,
            allowRead: true,
            allowRotate: false,
            allowWrite: true,
            stepUpRequired: true,
            rotationIntervalSeconds: 3600,
            expiresAt: new Date('2027-01-01T00:00:00.000Z'),
            revokedAt: new Date('2026-12-17T00:00:00.000Z'),
            revision: 3,
            createdBy: 'user-1',
            createdAt: new Date('2026-12-16T00:00:00.000Z'),
            updatedAt: new Date('2026-12-16T01:00:00.000Z'),
        }
        expect(toRuntimeAppSecretGrantRecord(row)).toEqual({
            id: row.id,
            organizationId: 'org-1',
            projectId: null,
            environmentId: null,
            serviceId: null,
            deploymentId: 'dep-1',
            secretRef: 'app-secret:API_KEY',
            pathPrefix: null,
            allowRead: true,
            allowRotate: false,
            allowWrite: true,
            stepUpRequired: true,
            rotationIntervalSeconds: 3600,
            expiresAt: '2027-01-01T00:00:00.000Z',
            revokedAt: '2026-12-17T00:00:00.000Z',
            revision: 3,
            createdBy: 'user-1',
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T01:00:00.000Z',
        })
    })

    it('round-trips cursors and rejects malformed ones', () => {
        const createdAt = new Date('2026-12-16T00:00:00.000Z')
        const cursor = encodeSecretGrantCursor(
            createdAt,
            '11111111-1111-4111-8111-111111111111'
        )
        expect(decodeSecretGrantCursor(cursor)).toEqual({
            createdAt,
            id: '11111111-1111-4111-8111-111111111111',
        })
        expect(decodeSecretGrantCursor('not-a-cursor')).toBeNull()
        expect(
            decodeSecretGrantCursor(
                Buffer.from(JSON.stringify({ id: 'x' }), 'utf8').toString(
                    'base64url'
                )
            )
        ).toBeNull()
    })
})
