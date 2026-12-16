import { describe, expect, it } from 'vitest'

import {
    canEditScimGroupRole,
    fromScimRoleSelectValue,
    isScimOrganizationRole,
    SCIM_NO_ROLE_VALUE,
    SCIM_ORGANIZATION_ROLE_OPTIONS,
    scimGroupDisplayMeta,
    scimGroupExternalIdSuffix,
    scimGroupRoleLabel,
    scimGroupScopeLabel,
    toScimRoleSelectValue,
} from './scim-groups-model'

describe('SCIM group mapping model', () => {
    it('offers the organization ladder and rejects platform role names', () => {
        expect(SCIM_ORGANIZATION_ROLE_OPTIONS.map((o) => o.value)).toEqual([
            'owner',
            'admin',
            'member',
            'viewer',
        ])
        expect(isScimOrganizationRole('admin')).toBe(true)
        expect(isScimOrganizationRole('operator')).toBe(false)
    })

    it('round-trips select values without using the empty string for no role', () => {
        expect(toScimRoleSelectValue(null)).toBe(SCIM_NO_ROLE_VALUE)
        expect(toScimRoleSelectValue('owner')).toBe('owner')
        expect(fromScimRoleSelectValue(SCIM_NO_ROLE_VALUE)).toBeNull()
        expect(fromScimRoleSelectValue('member')).toBe('member')
    })

    it('labels scope, role and member count', () => {
        expect(scimGroupScopeLabel({ organizationId: null })).toBe('Platform')
        expect(scimGroupScopeLabel({ organizationId: 'org-1' })).toBe(
            'Organization org-1'
        )
        expect(scimGroupRoleLabel(null)).toBe('No role')
        expect(scimGroupRoleLabel('viewer')).toBe('Viewer')
        expect(scimGroupRoleLabel('operator')).toBe('operator')
        expect(
            scimGroupDisplayMeta({
                organizationId: 'org-1',
                memberCount: 1,
            })
        ).toBe('Organization org-1 · 1 member')
        expect(
            scimGroupDisplayMeta({
                organizationId: null,
                memberCount: 3,
            })
        ).toBe('Platform · 3 members')
    })

    it('formats the external id suffix', () => {
        expect(scimGroupExternalIdSuffix(null)).toBe('')
        expect(scimGroupExternalIdSuffix('g-ext-1')).toBe(' · g-ext-1')
    })

    it('only allows role edits on organization-scoped groups', () => {
        expect(canEditScimGroupRole({ organizationId: 'org-1' })).toBe(true)
        expect(canEditScimGroupRole({ organizationId: null })).toBe(false)
    })
})
