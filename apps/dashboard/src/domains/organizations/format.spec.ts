import { describe, expect, it } from 'vitest'

import {
    ASSIGNABLE_ORGANIZATION_ROLES,
    ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS,
    invitationStatusHint,
    invitationStatusLabel,
    isAssignableOrganizationRole,
    isValidOrganizationSlug,
    organizationRoleDescription,
    organizationRoleLabel,
    organizationSlugPreview,
} from './format'

describe('organizationRoleLabel', () => {
    it('names the contract roles', () => {
        expect(organizationRoleLabel('owner')).toBe('Owner')
        expect(organizationRoleLabel('admin')).toBe('Admin')
        expect(organizationRoleLabel('member')).toBe('Member')
        expect(organizationRoleLabel('viewer')).toBe('Viewer')
    })

    it('humanises a custom slug and falls back to the least privileged word', () => {
        expect(organizationRoleLabel('release-manager')).toBe('Release manager')
        expect(organizationRoleLabel('AUDITOR')).toBe('Auditor')
        expect(organizationRoleLabel('')).toBe('Member')
    })
})

describe('organizationRoleDescription', () => {
    it('describes the built-in roles and never leaves a custom one blank', () => {
        expect(organizationRoleDescription('owner')).toContain('transfer')
        expect(organizationRoleDescription('admin')).toContain('members')
        expect(organizationRoleDescription('member')).toContain('projects')
        expect(organizationRoleDescription('viewer')).toContain('Read-only')
        expect(organizationRoleDescription('release-manager')).toContain(
            'defined for this organization'
        )
    })
})

describe('assignable roles', () => {
    it('offers every role except owner', () => {
        expect(ASSIGNABLE_ORGANIZATION_ROLES).toEqual([
            'admin',
            'member',
            'viewer',
        ])
        expect(
            ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS.map((option) => option.value)
        ).toEqual(['admin', 'member', 'viewer'])
        expect(
            ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS.every(
                (option) => option.label !== '' && option.description !== ''
            )
        ).toBe(true)
    })

    it('rejects the owner role, which only moves through transfer', () => {
        expect(isAssignableOrganizationRole('admin')).toBe(true)
        expect(isAssignableOrganizationRole('member')).toBe(true)
        expect(isAssignableOrganizationRole('viewer')).toBe(true)
        expect(isAssignableOrganizationRole('owner')).toBe(false)
        expect(isAssignableOrganizationRole('')).toBe(false)
    })
})

describe('invitation statuses', () => {
    it('gives every state a word and an explanation', () => {
        for (const status of [
            'pending',
            'accepted',
            'declined',
            'revoked',
            'expired',
        ] as const) {
            expect(invitationStatusLabel(status)).not.toBe('')
            expect(invitationStatusHint(status)).not.toBe('')
        }
        expect(invitationStatusLabel('pending')).toBe('Pending')
        expect(invitationStatusLabel('accepted')).toBe('Accepted')
        expect(invitationStatusHint('expired')).toContain('new invitation')
    })
})

describe('organizationSlugPreview', () => {
    it('derives a slug the contract accepts', () => {
        expect(organizationSlugPreview('Acme, Inc.')).toBe('acme-inc')
        expect(organizationSlugPreview('  Crème brûlée  ')).toBe('creme-brulee')
        expect(organizationSlugPreview('9 lives')).toBe('9-lives')
        expect(isValidOrganizationSlug(organizationSlugPreview('Acme'))).toBe(
            true
        )
    })

    it('returns nothing when the name cannot become a valid slug', () => {
        expect(organizationSlugPreview('x')).toBe('')
        expect(organizationSlugPreview('  ---  ')).toBe('')
        expect(organizationSlugPreview('')).toBe('')
    })

    it('caps the slug at 64 characters without leaving a trailing rule', () => {
        const preview = organizationSlugPreview(
            `${'a'.repeat(60)} ${'b'.repeat(20)}`
        )
        expect(preview.length).toBe(64)
        expect(isValidOrganizationSlug(preview)).toBe(true)
        expect(organizationSlugPreview(`${'a'.repeat(64)} !`)).toBe(
            'a'.repeat(64)
        )
    })
})

describe('isValidOrganizationSlug', () => {
    it('matches the contract: 2–64 lowercase characters, starting with a letter or digit', () => {
        expect(isValidOrganizationSlug('ab')).toBe(true)
        expect(isValidOrganizationSlug('a--b')).toBe(true)
        expect(isValidOrganizationSlug('A')).toBe(false)
        expect(isValidOrganizationSlug('-ab')).toBe(false)
        expect(isValidOrganizationSlug('ab_')).toBe(false)
        expect(isValidOrganizationSlug('a')).toBe(false)
        expect(isValidOrganizationSlug('a'.repeat(65))).toBe(false)
    })
})
