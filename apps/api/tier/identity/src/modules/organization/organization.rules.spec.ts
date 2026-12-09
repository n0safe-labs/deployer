import { describe, expect, it } from 'vitest'

import {
    assertAtLeast,
    assertLastOwnerRemains,
    assertOrganizationName,
    canChangeRole,
    canInvite,
    canManageMembers,
    canRemoveMember,
    canTransferOwnership,
    normalizeOrganizationSlug,
    ORGANIZATION_ROLE_RANK,
    rankOf,
    slugifyOrganizationName,
} from './organization.rules'

describe('organization role ladder', () => {
    it('ranks owner above admin above member above viewer', () => {
        expect(rankOf('owner')).toBeGreaterThan(rankOf('admin'))
        expect(rankOf('admin')).toBeGreaterThan(rankOf('member'))
        expect(rankOf('member')).toBeGreaterThan(rankOf('viewer'))
        expect(ORGANIZATION_ROLE_RANK).toEqual({
            owner: 3,
            admin: 2,
            member: 1,
            viewer: 0,
        })
    })

    it('ranks an unknown or absent role below every real role', () => {
        expect(rankOf('superAdmin')).toBe(-1)
        expect(rankOf('')).toBe(-1)
        expect(rankOf(null)).toBe(-1)
        expect(rankOf(undefined)).toBe(-1)
    })

    it('assertAtLeast refuses below the minimum and allows at or above it', () => {
        expect(assertAtLeast('viewer', 'admin')).not.toBeNull()
        expect(assertAtLeast('member', 'admin')).not.toBeNull()
        expect(assertAtLeast('admin', 'admin')).toBeNull()
        expect(assertAtLeast('owner', 'admin')).toBeNull()
        expect(assertAtLeast('owner', 'owner')).toBeNull()
    })

    it('lets administrator and owner manage members, but not member or viewer', () => {
        expect(canManageMembers('owner')).toBe(true)
        expect(canManageMembers('admin')).toBe(true)
        expect(canManageMembers('member')).toBe(false)
        expect(canManageMembers('viewer')).toBe(false)
        expect(canInvite('owner')).toBe(true)
        expect(canInvite('admin')).toBe(true)
        expect(canInvite('member')).toBe(false)
    })
})

describe('organization role-change ladder', () => {
    it('never lets anyone set the owner role', () => {
        for (const actor of ['owner', 'admin', 'member', 'viewer']) {
            expect(canChangeRole(actor, 'owner')).toBe(false)
        }
    })

    it('lets an owner grant admin, member and viewer', () => {
        expect(canChangeRole('owner', 'admin')).toBe(true)
        expect(canChangeRole('owner', 'member')).toBe(true)
        expect(canChangeRole('owner', 'viewer')).toBe(true)
    })

    it('lets an admin grant only member and viewer', () => {
        expect(canChangeRole('admin', 'admin')).toBe(false)
        expect(canChangeRole('admin', 'member')).toBe(true)
        expect(canChangeRole('admin', 'viewer')).toBe(true)
    })

    it('lets member and viewer grant nothing', () => {
        for (const target of ['admin', 'member', 'viewer']) {
            expect(canChangeRole('member', target)).toBe(false)
            expect(canChangeRole('viewer', target)).toBe(false)
        }
    })
})

describe('organization removal ladder', () => {
    it('lets an owner remove every real role, subject to the last-owner invariant applied separately', () => {
        expect(canRemoveMember('owner', 'owner')).toBe(true)
        expect(canRemoveMember('owner', 'admin')).toBe(true)
        expect(canRemoveMember('owner', 'member')).toBe(true)
        expect(canRemoveMember('owner', 'viewer')).toBe(true)
    })

    it('lets an admin remove only member and viewer', () => {
        expect(canRemoveMember('admin', 'owner')).toBe(false)
        expect(canRemoveMember('admin', 'admin')).toBe(false)
        expect(canRemoveMember('admin', 'member')).toBe(true)
        expect(canRemoveMember('admin', 'viewer')).toBe(true)
    })

    it('lets nobody below admin remove anyone', () => {
        for (const target of ['owner', 'admin', 'member', 'viewer']) {
            expect(canRemoveMember('member', target)).toBe(false)
            expect(canRemoveMember('viewer', target)).toBe(false)
        }
    })

    it('lets only an owner transfer ownership', () => {
        expect(canTransferOwnership('owner')).toBe(true)
        expect(canTransferOwnership('admin')).toBe(false)
        expect(canTransferOwnership('member')).toBe(false)
        expect(canTransferOwnership('viewer')).toBe(false)
    })
})

describe('last-owner invariant', () => {
    it('refuses removing or demoting the only owner', () => {
        expect(assertLastOwnerRemains(1, true)).not.toBeNull()
        expect(assertLastOwnerRemains(0, true)).not.toBeNull()
    })

    it('allows an owner action when another owner remains', () => {
        expect(assertLastOwnerRemains(2, true)).toBeNull()
    })

    it('does not apply to a non-owner target', () => {
        expect(assertLastOwnerRemains(1, false)).toBeNull()
        expect(assertLastOwnerRemains(0, false)).toBeNull()
    })
})

describe('organization slug and name rules', () => {
    it('derives a lowercase hyphenated slug from a display name', () => {
        expect(slugifyOrganizationName('Acme Rockets')).toBe('acme-rockets')
        expect(slugifyOrganizationName('  Ünïcode & Co.  ')).toBe('unicode-co')
        expect(slugifyOrganizationName('---')).toBe('organization')
        expect(slugifyOrganizationName('A')).toBe('organization')
    })

    it('bounds the generated slug to the contract maximum', () => {
        const slug = slugifyOrganizationName('x'.repeat(120))
        expect(slug.length).toBeLessThanOrEqual(48)
    })

    it('normalizes an operator-supplied slug and refuses illegal shapes', () => {
        expect(normalizeOrganizationSlug('  Acme-Rockets ')).toBe(
            'acme-rockets'
        )
        expect(normalizeOrganizationSlug('a')).toBeNull()
        expect(normalizeOrganizationSlug('has spaces')).toBeNull()
        expect(normalizeOrganizationSlug('-leading')).toBeNull()
        expect(normalizeOrganizationSlug('trailing-')).toBeNull()
        expect(normalizeOrganizationSlug('a'.repeat(49))).toBeNull()
    })

    it('refuses blank and oversized names', () => {
        expect(assertOrganizationName('   ')).not.toBeNull()
        expect(assertOrganizationName('x'.repeat(81))).not.toBeNull()
        expect(assertOrganizationName('Acme')).toBeNull()
    })
})
