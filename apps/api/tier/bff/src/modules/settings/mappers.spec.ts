import { describe, expect, it } from 'vitest'

import type { SelfExport } from '@deployer/identity-contracts'

import { toAccountExport } from './mappers'

const now = new Date('2026-03-04T10:00:00.000Z')

const exported: SelfExport = {
    exportedAt: now,
    user: {
        id: 'user-1',
        name: 'Ada',
        email: 'ada@example.com',
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
    },
    sessions: [],
    apiKeys: [],
    passkeys: [
        {
            id: 'passkey-1',
            name: 'Work laptop',
            createdAt: now,
            deviceType: 'singleDevice',
            backedUp: false,
            transports: ['internal', 'hybrid'],
        },
    ],
    twoFactorEnabled: true,
    grants: [
        {
            roleName: 'viewer',
            permissions: null,
            effect: 'allow',
            scopeType: 'platform',
            scopeId: null,
            source: 'manual',
            createdAt: now,
            expiresAt: null,
            revokedAt: null,
        },
    ],
    organizationMemberships: [],
    projectMemberships: [],
    groupMemberships: [],
    notificationPreferences: null,
    pushSubscriptions: [],
    audit: [
        {
            id: 1,
            action: 'sign-in',
            actorId: 'user-1',
            targetId: 'user-1',
            ip: null,
            userAgent: null,
            detail: { method: 'password' },
            createdAt: now,
        },
    ],
    auditTruncated: false,
}

describe('toAccountExport', () => {
    it('maps the self export into the screen document with ISO dates', () => {
        const document = toAccountExport(exported)

        expect(document.exportedAt).toBe('2026-03-04T10:00:00.000Z')
        expect(document.passkeys[0]).toEqual({
            id: 'passkey-1',
            name: 'Work laptop',
            createdAt: '2026-03-04T10:00:00.000Z',
            deviceType: 'singleDevice',
            backedUp: false,
            transports: ['internal', 'hybrid'],
        })
        expect(document.twoFactorEnabled).toBe(true)
        expect(document.audit[0]?.createdAt).toBe('2026-03-04T10:00:00.000Z')
    })

    it('never carries a passkey public key or credential id', () => {
        const document = toAccountExport(exported)
        const keys = Object.keys(document.passkeys[0] ?? {})
        expect(keys).not.toContain('publicKey')
        expect(keys).not.toContain('credentialID')
        expect(keys).not.toContain('credentialId')
    })

    it('keeps the audit truncation fact', () => {
        expect(
            toAccountExport({ ...exported, auditTruncated: true })
                .auditTruncated
        ).toBe(true)
    })
})
