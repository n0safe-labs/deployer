import { describe, expect, it } from 'vitest'

import {
    isRoleBindingRole,
    isRoleBindingScopeType,
    isRoleBindingSubjectType,
    isValidRoleBindingScope,
    ROLE_BINDING_ROLE_OPTIONS,
    ROLE_BINDING_SCOPE_TYPE_OPTIONS,
    ROLE_BINDING_SUBJECT_TYPE_OPTIONS,
    roleBindingRolesFor,
    roleBindingScopeSummary,
    roleBindingScopeTypeLabel,
    roleBindingSubjectSummary,
    roleBindingSubjectTypeLabel,
} from './role-bindings'

describe('role binding option labels', () => {
    it('covers every subject, scope and role with a non-empty label', () => {
        expect(ROLE_BINDING_SUBJECT_TYPE_OPTIONS.map((o) => o.value)).toEqual([
            'user',
            'group',
            'service',
        ])
        expect(ROLE_BINDING_SCOPE_TYPE_OPTIONS.map((o) => o.value)).toEqual([
            'organization',
            'project',
            'environment',
            'service',
        ])
        expect(ROLE_BINDING_ROLE_OPTIONS.map((o) => o.value)).toEqual([
            'owner',
            'admin',
            'member',
            'viewer',
        ])
        for (const option of [
            ...ROLE_BINDING_SUBJECT_TYPE_OPTIONS,
            ...ROLE_BINDING_SCOPE_TYPE_OPTIONS,
            ...ROLE_BINDING_ROLE_OPTIONS,
        ]) {
            expect(option.label).not.toBe('')
            expect(option.description).not.toBe('')
        }
        expect(roleBindingSubjectTypeLabel('group')).toBe('Group')
        expect(roleBindingScopeTypeLabel('environment')).toBe('Environment')
    })

    it('only offers owner when the actor can grant owner', () => {
        expect(roleBindingRolesFor(true).map((o) => o.value)).toEqual([
            'owner',
            'admin',
            'member',
            'viewer',
        ])
        expect(roleBindingRolesFor(false).map((o) => o.value)).toEqual([
            'admin',
            'member',
            'viewer',
        ])
    })
})

describe('role binding guards', () => {
    it('accepts the contract enums and rejects unknown values', () => {
        expect(isRoleBindingSubjectType('user')).toBe(true)
        expect(isRoleBindingSubjectType('robot')).toBe(false)
        expect(isRoleBindingScopeType('project')).toBe(true)
        expect(isRoleBindingScopeType('tenant')).toBe(false)
        expect(isRoleBindingRole('owner')).toBe(true)
        expect(isRoleBindingRole('superAdmin')).toBe(false)
    })
})

describe('role binding scope coherence', () => {
    it('requires no scope id for organization scope and a non-empty id otherwise', () => {
        expect(isValidRoleBindingScope('organization', '')).toBe(true)
        expect(isValidRoleBindingScope('organization', '  ')).toBe(true)
        expect(isValidRoleBindingScope('organization', 'p-1')).toBe(false)
        expect(isValidRoleBindingScope('project', 'p-1')).toBe(true)
        expect(isValidRoleBindingScope('project', '')).toBe(false)
        expect(isValidRoleBindingScope('environment', '  ')).toBe(false)
        expect(isValidRoleBindingScope('service', 's-1')).toBe(true)
    })
})

describe('role binding summaries', () => {
    it('words subject and scope summaries without printing a null scope id', () => {
        expect(
            roleBindingSubjectSummary({
                subjectType: 'user',
                subjectId: 'u-1',
            })
        ).toBe('User u-1')
        expect(
            roleBindingScopeSummary({
                scopeType: 'organization',
                scopeId: null,
            })
        ).toBe('Organization')
        expect(
            roleBindingScopeSummary({
                scopeType: 'project',
                scopeId: 'p-1',
            })
        ).toBe('Project p-1')
        expect(
            roleBindingScopeSummary({
                scopeType: 'service',
                scopeId: 's-1',
            })
        ).toBe('Service s-1')
    })
})
