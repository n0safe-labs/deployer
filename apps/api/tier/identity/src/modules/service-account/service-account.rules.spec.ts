import { afterEach, describe, expect, it } from 'vitest'

import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'

import {
    ServiceAccountExpired,
    ServiceAccountForbidden,
    ServiceAccountInvalid,
    ServiceAccountRevoked,
} from './service-account.errors'
import {
    assertAccountUsable,
    assertRoleBelowCeiling,
    assertTokenRotatable,
    normalizeMemberships,
    validateExpiryDays,
    validateOverlapHours,
} from './service-account.rules'

describe('service account role ceiling', () => {
    afterEach(() => {
        clearRoleSnapshot()
    })

    it('allows known platform roles strictly ranked below the caller role', () => {
        expect(assertRoleBelowCeiling('superAdmin', 'admin')).toBeNull()
        expect(assertRoleBelowCeiling('superAdmin', 'operator')).toBeNull()
        expect(assertRoleBelowCeiling('superAdmin', 'viewer')).toBeNull()
        expect(assertRoleBelowCeiling('superAdmin', 'user')).toBeNull()
        expect(assertRoleBelowCeiling('admin', 'operator')).toBeNull()
        expect(assertRoleBelowCeiling('admin', 'viewer')).toBeNull()
        expect(assertRoleBelowCeiling('operator', 'viewer')).toBeNull()
        expect(assertRoleBelowCeiling('viewer', 'user')).toBeNull()
    })

    it('refuses equal, higher, project-scoped and unknown roles with a ceiling reason', () => {
        for (const [actor, target] of [
            ['admin', 'admin'],
            ['admin', 'superAdmin'],
            ['operator', 'admin'],
            ['viewer', 'operator'],
            ['admin', 'owner'],
            ['admin', 'maintainer'],
            ['admin', 'not-a-role'],
        ] as const) {
            const refusal = assertRoleBelowCeiling(actor, target)
            expect(refusal).toBeInstanceOf(ServiceAccountForbidden)
            expect(refusal?.reason).toContain('ceiling')
            expect(refusal?.publicMessage()).toContain(
                'service_account_forbidden'
            )
        }
    })

    it('refuses when the caller role cannot mint any role', () => {
        const refusal = assertRoleBelowCeiling('user', 'viewer')
        expect(refusal).toBeInstanceOf(ServiceAccountForbidden)
        expect(refusal?.reason).toContain(
            'cannot mint any service account role'
        )
        expect(refusal?.reason).toContain('"user"')
    })

    it('uses the loaded role snapshot to reject non-platform custom targets', () => {
        installRoleSnapshot(1, [
            {
                name: 'platformBot',
                permissions: ['project:read'],
                scope: 'platform',
            },
            {
                name: 'projectBot',
                permissions: ['project:read'],
                scope: 'project',
            },
            {
                name: 'viewer',
                permissions: ['project:read'],
                scope: 'platform',
            },
        ])
        expect(assertRoleBelowCeiling('admin', 'platformBot')).toBeNull()
        expect(assertRoleBelowCeiling('admin', 'projectBot')).toBeInstanceOf(
            ServiceAccountForbidden
        )
    })
})

describe('service account input validation', () => {
    it('normalizes trimmed memberships and rejects duplicate scopes', () => {
        const ok = normalizeMemberships([
            { scopeType: 'project', scopeId: ' p-1 ', role: 'member' },
            { scopeType: 'group', scopeId: 'g-1', role: 'viewer' },
            { scopeType: 'environment', scopeId: 'e-1', role: 'deployer' },
        ])
        expect(ok).toEqual({
            ok: true,
            memberships: [
                { scopeType: 'project', scopeId: 'p-1', role: 'member' },
                { scopeType: 'group', scopeId: 'g-1', role: 'viewer' },
                { scopeType: 'environment', scopeId: 'e-1', role: 'deployer' },
            ],
        })
        const duplicate = normalizeMemberships([
            { scopeType: 'project', scopeId: 'p-1', role: 'member' },
            { scopeType: 'project', scopeId: ' p-1 ', role: 'viewer' },
        ])
        expect(duplicate.ok).toBe(false)
        if (!duplicate.ok) {
            expect(duplicate.error).toBeInstanceOf(ServiceAccountInvalid)
            expect(duplicate.error.publicMessage()).toContain('duplicate')
        }
    })

    it('rejects unknown scopes, blank scope ids and unknown roles', () => {
        expect(
            normalizeMemberships([
                {
                    scopeType: 'tenant' as never,
                    scopeId: 'x',
                    role: 'viewer',
                },
            ]).ok
        ).toBe(false)
        expect(
            normalizeMemberships([
                { scopeType: 'project', scopeId: ' ', role: 'viewer' },
            ]).ok
        ).toBe(false)
        expect(
            normalizeMemberships([
                { scopeType: 'project', scopeId: 'p-1', role: 'nope' },
            ]).ok
        ).toBe(false)
        expect(
            normalizeMemberships([
                { scopeType: 'project', scopeId: 'p-1', role: 'x'.repeat(65) },
            ]).ok
        ).toBe(false)
    })

    it('bounds expiry days 1..365 and overlap hours 1..72', () => {
        expect(validateExpiryDays(undefined, null)).toEqual({
            ok: true,
            days: null,
        })
        expect(validateExpiryDays(365, null)).toEqual({
            ok: true,
            days: 365,
        })
        for (const value of [0, 366, 1.5, Number.NaN]) {
            expect(validateExpiryDays(value, null).ok).toBe(false)
        }
        expect(validateOverlapHours(undefined)).toEqual({
            ok: true,
            hours: 24,
        })
        expect(validateOverlapHours(72)).toEqual({ ok: true, hours: 72 })
        for (const value of [0, 73, 1.5]) {
            expect(validateOverlapHours(value).ok).toBe(false)
        }
    })
})

describe('service account state rules', () => {
    const now = new Date('2026-12-16T12:00:00Z')

    it('refuses revoked and expired accounts', () => {
        expect(
            assertAccountUsable(
                { status: 'revoked', revokedAt: now, expiresAt: null },
                now
            )
        ).toBeInstanceOf(ServiceAccountRevoked)
        expect(
            assertAccountUsable(
                { status: 'active', revokedAt: null, expiresAt: now },
                now
            )
        ).toBeInstanceOf(ServiceAccountExpired)
        expect(
            assertAccountUsable(
                {
                    status: 'active',
                    revokedAt: null,
                    expiresAt: new Date(now.getTime() + 1),
                },
                now
            )
        ).toBeNull()
    })

    it('refuses revoked, already rotated and expired tokens', () => {
        expect(
            assertTokenRotatable(
                { revokedAt: now, rotatedToId: null, expiresAt: now },
                now
            )
        ).toBeInstanceOf(ServiceAccountRevoked)
        expect(
            assertTokenRotatable(
                { revokedAt: null, rotatedToId: 'token-2', expiresAt: now },
                now
            )
        ).toBeInstanceOf(ServiceAccountInvalid)
        expect(
            assertTokenRotatable(
                { revokedAt: null, rotatedToId: null, expiresAt: now },
                now
            )
        ).toBeInstanceOf(ServiceAccountExpired)
    })
})
