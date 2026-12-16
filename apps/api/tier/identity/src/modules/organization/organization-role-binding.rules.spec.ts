import { describe, expect, it } from 'vitest'

import {
    assertRoleBindingRole,
    assertRoleBindingScope,
    assertRoleBindingSubject,
    bindingCoversTarget,
    canGrantRole,
    canManageRoleBindings,
    canRemoveRoleBinding,
    permissionsOfOrganizationRole,
    resolveEffectiveAccess,
    type EffectiveAccessTarget,
    type ResolvableRoleBinding,
} from './organization-role-binding.rules'
import { OrganizationInvalid } from './organization.errors'

const binding = (
    overrides: Partial<ResolvableRoleBinding> & { id: string }
): ResolvableRoleBinding => ({
    organizationId: 'org-1',
    subjectType: 'user',
    subjectId: 'u-1',
    role: 'viewer',
    scopeType: 'organization',
    scopeId: null,
    ...overrides,
})

const orgTarget: EffectiveAccessTarget = {
    scopeType: 'organization',
    scopeId: null,
    projectId: null,
}

const projectTarget: EffectiveAccessTarget = {
    scopeType: 'project',
    scopeId: 'p-1',
    projectId: 'p-1',
}

const environmentTarget: EffectiveAccessTarget = {
    scopeType: 'environment',
    scopeId: 'e-1',
    projectId: 'p-1',
}

const serviceTarget: EffectiveAccessTarget = {
    scopeType: 'service',
    scopeId: 's-1',
    projectId: 'p-1',
}

describe('role binding validation rules', () => {
    it('requires a null scope id for organization scope and a non-empty one for narrower scopes', () => {
        expect(assertRoleBindingScope('organization', null)).toBeNull()
        expect(assertRoleBindingScope('organization', undefined)).toBeNull()
        expect(assertRoleBindingScope('project', 'p-1')).toBeNull()
        expect(assertRoleBindingScope('environment', 'e-1')).toBeNull()
        expect(assertRoleBindingScope('service', 's-1')).toBeNull()

        expect(assertRoleBindingScope('organization', 'x')).toBeInstanceOf(
            OrganizationInvalid
        )
        expect(assertRoleBindingScope('project', null)).toBeInstanceOf(
            OrganizationInvalid
        )
        expect(assertRoleBindingScope('project', '   ')).toBeInstanceOf(
            OrganizationInvalid
        )
        expect(assertRoleBindingScope('space', 'x')).toBeInstanceOf(
            OrganizationInvalid
        )
    })

    it('validates subject types, non-empty subject ids and roles', () => {
        expect(assertRoleBindingSubject('user', 'u-1')).toBeNull()
        expect(assertRoleBindingSubject('group', 'g-1')).toBeNull()
        expect(assertRoleBindingSubject('service', 'svc-1')).toBeNull()
        expect(assertRoleBindingSubject('robot', 'x')).toBeInstanceOf(
            OrganizationInvalid
        )
        expect(assertRoleBindingSubject('user', '')).toBeInstanceOf(
            OrganizationInvalid
        )
        expect(assertRoleBindingRole('owner')).toBeNull()
        expect(assertRoleBindingRole('superAdmin')).toBeInstanceOf(
            OrganizationInvalid
        )
    })
})

describe('role binding rank ceiling', () => {
    it('lets owner and admin manage bindings, but not member or viewer', () => {
        expect(canManageRoleBindings('owner')).toBe(true)
        expect(canManageRoleBindings('admin')).toBe(true)
        expect(canManageRoleBindings('member')).toBe(false)
        expect(canManageRoleBindings('viewer')).toBe(false)
    })

    it('only an owner can grant owner; an admin may grant at most admin', () => {
        expect(canGrantRole('owner', 'owner')).toBe(true)
        expect(canGrantRole('owner', 'admin')).toBe(true)
        expect(canGrantRole('admin', 'owner')).toBe(false)
        expect(canGrantRole('admin', 'admin')).toBe(true)
        expect(canGrantRole('admin', 'member')).toBe(true)
        expect(canGrantRole('admin', 'viewer')).toBe(true)
        expect(canGrantRole('member', 'viewer')).toBe(false)
        expect(canGrantRole('viewer', 'viewer')).toBe(false)
        expect(canGrantRole('owner', 'SuperAdmin')).toBe(false)
    })

    it('applies the same ceiling when removing a binding', () => {
        expect(canRemoveRoleBinding('owner', 'owner')).toBe(true)
        expect(canRemoveRoleBinding('admin', 'owner')).toBe(false)
        expect(canRemoveRoleBinding('admin', 'admin')).toBe(true)
        expect(canRemoveRoleBinding('admin', 'viewer')).toBe(true)
        expect(canRemoveRoleBinding('member', 'viewer')).toBe(false)
        expect(canRemoveRoleBinding('owner', 'bogus')).toBe(false)
    })
})

describe('organization role permissions', () => {
    it('maps every role to a stable capability list', () => {
        expect(permissionsOfOrganizationRole('owner')).toEqual(
            expect.arrayContaining([
                'organization:delete',
                'organization:ownership:transfer',
                'organization:role-bindings:manage',
            ])
        )
        expect(permissionsOfOrganizationRole('admin')).toContain(
            'organization:role-bindings:manage'
        )
        expect(permissionsOfOrganizationRole('admin')).not.toContain(
            'organization:delete'
        )
        expect(permissionsOfOrganizationRole('member')).toContain(
            'project:write'
        )
        expect(permissionsOfOrganizationRole('member')).not.toContain(
            'organization:members:manage'
        )
        expect(permissionsOfOrganizationRole('viewer')).toEqual([
            'organization:read',
            'project:read',
        ])
        expect(permissionsOfOrganizationRole('unknown')).toEqual([])
        expect(permissionsOfOrganizationRole(null)).toEqual([])
    })
})

describe('bindingCoversTarget', () => {
    it('lets organization bindings cover every descendant scope', () => {
        const orgBinding = binding({
            id: 'b-org',
            scopeType: 'organization',
            scopeId: null,
        })
        for (const target of [
            orgTarget,
            projectTarget,
            environmentTarget,
            serviceTarget,
        ]) {
            expect(bindingCoversTarget(orgBinding, target)).toBe(true)
        }
    })

    it('lets project bindings cover their project and descendants with that parent', () => {
        const projectBinding = binding({
            id: 'b-project',
            scopeType: 'project',
            scopeId: 'p-1',
        })
        expect(bindingCoversTarget(projectBinding, projectTarget)).toBe(true)
        expect(bindingCoversTarget(projectBinding, environmentTarget)).toBe(
            true
        )
        expect(bindingCoversTarget(projectBinding, serviceTarget)).toBe(true)
        expect(bindingCoversTarget(projectBinding, orgTarget)).toBe(false)
        expect(
            bindingCoversTarget(projectBinding, {
                scopeType: 'project',
                scopeId: 'p-2',
                projectId: 'p-2',
            })
        ).toBe(false)
        expect(
            bindingCoversTarget(projectBinding, {
                scopeType: 'environment',
                scopeId: 'e-2',
                projectId: 'p-2',
            })
        ).toBe(false)
    })

    it('treats environment and service bindings as exact matches only', () => {
        const envBinding = binding({
            id: 'b-env',
            scopeType: 'environment',
            scopeId: 'e-1',
        })
        const svcBinding = binding({
            id: 'b-svc',
            scopeType: 'service',
            scopeId: 's-1',
        })
        expect(bindingCoversTarget(envBinding, environmentTarget)).toBe(true)
        expect(bindingCoversTarget(envBinding, projectTarget)).toBe(false)
        expect(bindingCoversTarget(envBinding, orgTarget)).toBe(false)
        expect(
            bindingCoversTarget(envBinding, {
                ...environmentTarget,
                scopeId: 'e-2',
            })
        ).toBe(false)
        expect(bindingCoversTarget(svcBinding, serviceTarget)).toBe(true)
        expect(bindingCoversTarget(svcBinding, projectTarget)).toBe(false)
        expect(
            bindingCoversTarget(svcBinding, {
                ...serviceTarget,
                scopeId: 's-2',
            })
        ).toBe(false)
    })
})

describe('resolveEffectiveAccess', () => {
    it('falls back to membership across descendant scopes', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'member',
            bindings: [],
            groupIds: [],
            target: environmentTarget,
        })
        expect(answer).toMatchObject({
            organizationId: 'org-1',
            subjectId: 'u-1',
            role: 'member',
            roleRank: 1,
            scopeType: 'environment',
            scopeId: 'e-1',
            permissions: ['organization:read', 'project:read', 'project:write'],
        })
        expect(answer.sources).toEqual([
            expect.objectContaining({
                kind: 'membership',
                role: 'member',
                scopeType: 'organization',
                scopeId: null,
            }),
        ])
    })

    it('chooses the highest rank across membership, direct and group bindings', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'member',
            bindings: [
                binding({
                    id: 'b-user',
                    subjectType: 'user',
                    subjectId: 'u-1',
                    role: 'viewer',
                    scopeType: 'organization',
                }),
                binding({
                    id: 'b-group',
                    subjectType: 'group',
                    subjectId: 'g-1',
                    role: 'admin',
                    scopeType: 'project',
                    scopeId: 'p-1',
                }),
            ],
            groupIds: ['g-1'],
            target: projectTarget,
        })
        expect(answer.role).toBe('admin')
        expect(answer.roleRank).toBe(2)
        expect(answer.sources.map((source) => source.role)).toEqual([
            'admin',
            'member',
            'viewer',
        ])
        expect(answer.sources[0]).toMatchObject({
            kind: 'binding',
            bindingId: 'b-group',
            subjectType: 'group',
            subjectId: 'g-1',
        })
    })

    it('ignores group bindings when the user is not in the group', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'member',
            bindings: [
                binding({
                    id: 'b-group',
                    subjectType: 'group',
                    subjectId: 'g-2',
                    role: 'owner',
                    scopeType: 'organization',
                }),
            ],
            groupIds: ['g-1'],
            target: orgTarget,
        })
        expect(answer.role).toBe('member')
        expect(answer.sources).toHaveLength(1)
    })

    it('does not let a project binding cover the organization target', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'viewer',
            bindings: [
                binding({
                    id: 'b-project',
                    role: 'owner',
                    scopeType: 'project',
                    scopeId: 'p-1',
                }),
            ],
            groupIds: [],
            target: orgTarget,
        })
        expect(answer.role).toBe('viewer')
        expect(answer.sources).toHaveLength(1)
    })

    it('lets a project binding lift the role for its environment descendant', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'viewer',
            bindings: [
                binding({
                    id: 'b-project',
                    role: 'admin',
                    scopeType: 'project',
                    scopeId: 'p-1',
                }),
            ],
            groupIds: [],
            target: environmentTarget,
        })
        expect(answer.role).toBe('admin')
        expect(answer.permissions).toContain('organization:members:manage')
    })

    it('never resolves bindings from another organization', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: null,
            bindings: [
                binding({
                    id: 'b-other',
                    organizationId: 'org-2',
                    subjectId: 'u-1',
                    role: 'owner',
                    scopeType: 'organization',
                }),
            ],
            groupIds: [],
            target: orgTarget,
        })
        expect(answer.role).toBeNull()
        expect(answer.roleRank).toBe(-1)
        expect(answer.permissions).toEqual([])
        expect(answer.sources).toEqual([])
    })

    it('matches service subjects directly and never through groups', () => {
        const direct = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'svc-1',
            subjectType: 'service',
            membershipRole: null,
            bindings: [
                binding({
                    id: 'b-svc',
                    subjectType: 'service',
                    subjectId: 'svc-1',
                    role: 'member',
                    scopeType: 'service',
                    scopeId: 's-1',
                }),
                binding({
                    id: 'b-group',
                    subjectType: 'group',
                    subjectId: 'svc-1',
                    role: 'owner',
                    scopeType: 'service',
                    scopeId: 's-1',
                }),
            ],
            groupIds: ['svc-1'],
            target: serviceTarget,
        })
        expect(direct.role).toBe('member')
        expect(direct.sources).toHaveLength(1)
        expect(direct.sources[0]?.bindingId).toBe('b-svc')
    })

    it('ignores an unknown stored role instead of granting authority', () => {
        const answer = resolveEffectiveAccess({
            organizationId: 'org-1',
            subjectId: 'u-1',
            membershipRole: 'custom-role',
            bindings: [
                binding({
                    id: 'b-unknown',
                    role: 'superAdmin',
                    scopeType: 'organization',
                }),
            ],
            groupIds: [],
            target: orgTarget,
        })
        expect(answer.role).toBeNull()
        expect(answer.roleRank).toBe(-1)
        expect(answer.permissions).toEqual([])
    })
})
