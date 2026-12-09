import { describe, expect, it } from 'vitest'

import {
    activeOrganizationIdOf,
    organizationCapabilitiesOf,
    organizationRoleLabelOf,
    organizationRoleOf,
    toInvitation,
    toInvitationPreview,
    toMember,
    toOrganization,
    toOrganizationContext,
    type OrganizationRow,
} from './organizations.mapper'

const organizationRow = {
    id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    role: 'owner',
    memberCount: 3,
}

describe('organization capabilities', () => {
    it('gives an owner every capability', () => {
        expect(organizationCapabilitiesOf('owner', 'user')).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: true,
            canDelete: true,
        })
    })

    it('lets an admin run the organization but not transfer or delete it', () => {
        expect(organizationCapabilitiesOf('admin', 'user')).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('gives a member no administrative capability', () => {
        expect(organizationCapabilitiesOf('member', 'user')).toEqual({
            canManage: false,
            canInvite: false,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('fails closed for a role the screen does not know', () => {
        expect(organizationCapabilitiesOf('billing', 'user')).toEqual({
            canManage: false,
            canInvite: false,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('gives a platform administrator every capability whatever the organization role', () => {
        expect(organizationCapabilitiesOf('member', 'admin')).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: true,
            canDelete: true,
        })
        expect(organizationCapabilitiesOf(null, 'superAdmin')).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: true,
            canDelete: true,
        })
    })
})

describe('organization role labels', () => {
    it('words the known roles', () => {
        expect(organizationRoleLabelOf('owner')).toBe('Owner')
        expect(organizationRoleLabelOf('admin')).toBe('Admin')
        expect(organizationRoleLabelOf('member')).toBe('Member')
    })

    it('humanises a custom role instead of hiding it', () => {
        expect(organizationRoleLabelOf('billing-manager')).toBe(
            'Billing manager'
        )
    })

    it('reads an empty role as member', () => {
        expect(organizationRoleOf(null)).toBe('member')
        expect(organizationRoleOf('  ')).toBe('member')
        expect(organizationRoleOf('OWNER')).toBe('owner')
    })
})

describe('organization rows', () => {
    it('keeps an answered member count and a null one', () => {
        expect(toOrganization(organizationRow)).toEqual({
            id: 'org-1',
            name: 'Acme',
            slug: 'acme',
            role: 'owner',
            roleLabel: 'Owner',
            memberCount: 3,
        })
        expect(
            toOrganization({ ...organizationRow, memberCount: null })
                .memberCount
        ).toBeNull()
        expect(
            toOrganization({ ...organizationRow, memberCount: undefined })
                .memberCount
        ).toBeNull()
    })

    it('uses the count the caller knows when identity does not answer one', () => {
        expect(
            toOrganization({ ...organizationRow, memberCount: null }, 1)
                .memberCount
        ).toBe(1)
    })
})

describe('organization context', () => {
    const ownerRow: OrganizationRow = {
        ...organizationRow,
        id: 'org-1',
        role: 'owner',
    }
    const adminRow: OrganizationRow = {
        id: 'org-2',
        name: 'Beta',
        slug: 'beta',
        role: 'admin',
        memberCount: 1,
    }
    const rows: OrganizationRow[] = [ownerRow, adminRow]

    it('takes identity’s active organization and that role’s capabilities', () => {
        const context = toOrganizationContext(
            { data: rows, activeOrganizationId: 'org-2' },
            'user'
        )

        expect(context.activeOrganizationId).toBe('org-2')
        expect(context.organizations).toHaveLength(2)
        expect(context.capabilities).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('prefers the id the switch just named', () => {
        const context = toOrganizationContext(
            { data: rows, activeOrganizationId: 'org-1' },
            'user',
            'org-2'
        )

        expect(context.activeOrganizationId).toBe('org-2')
        expect(context.capabilities.canTransfer).toBe(false)
    })

    it('falls back to the first membership only when the session names none', () => {
        expect(
            activeOrganizationIdOf({
                data: rows,
                activeOrganizationId: null,
            })
        ).toBe('org-1')
    })

    it('answers no active organization and no capability when the caller belongs to none', () => {
        expect(
            toOrganizationContext(
                { data: [], activeOrganizationId: null },
                'user'
            )
        ).toEqual({
            activeOrganizationId: null,
            organizations: [],
            capabilities: {
                canManage: false,
                canInvite: false,
                canTransfer: false,
                canDelete: false,
            },
        })
    })
})

describe('member rows', () => {
    it('marks the caller and reads a flat row', () => {
        expect(
            toMember(
                {
                    userId: 'u-1',
                    name: 'Ada',
                    email: 'ada@example.com',
                    role: 'owner',
                    joinedAt: new Date('2026-12-01T00:00:00Z'),
                },
                'u-1'
            )
        ).toEqual({
            userId: 'u-1',
            name: 'Ada',
            email: 'ada@example.com',
            role: 'owner',
            roleLabel: 'Owner',
            isYou: true,
            joinedAt: '2026-12-01T00:00:00.000Z',
        })
    })

    it('reads a nested user and keeps an unknown join date null', () => {
        expect(
            toMember(
                {
                    userId: 'u-2',
                    role: 'member',
                    user: { name: 'Bob', email: 'bob@example.com' },
                },
                'u-1'
            )
        ).toMatchObject({
            name: 'Bob',
            email: 'bob@example.com',
            isYou: false,
            joinedAt: null,
        })
    })

    it('falls back to the user id rather than drawing an empty name', () => {
        expect(
            toMember({ userId: 'u-3', role: 'member' }, 'u-1')
        ).toMatchObject({
            name: 'u-3',
            email: '',
        })
    })
})

describe('invitation rows', () => {
    const row = {
        id: 'inv-1',
        email: 'cara@example.com',
        role: 'admin',
        status: 'pending' as const,
        createdAt: new Date('2026-12-08T09:00:00Z'),
        expiresAt: new Date('2026-12-11T09:00:00Z'),
        invitedByEmail: 'ada@example.com',
    }

    it('maps the ledger row', () => {
        expect(toInvitation(row)).toEqual({
            id: 'inv-1',
            email: 'cara@example.com',
            role: 'admin',
            roleLabel: 'Admin',
            status: 'pending',
            createdAt: '2026-12-08T09:00:00.000Z',
            expiresAt: '2026-12-11T09:00:00.000Z',
            invitedBy: 'ada@example.com',
        })
    })

    it('maps the public preview and its state', () => {
        expect(
            toInvitationPreview({
                organizationName: 'Acme',
                organizationSlug: 'acme',
                email: 'cara@example.com',
                role: 'member',
                expiresAt: new Date('2026-12-11T09:00:00Z'),
                status: 'expired',
            })
        ).toEqual({
            organizationName: 'Acme',
            organizationSlug: 'acme',
            email: 'cara@example.com',
            role: 'member',
            roleLabel: 'Member',
            invitedBy: null,
            expiresAt: '2026-12-11T09:00:00.000Z',
            state: 'expired',
        })
    })
})
