import { describe, expect, it } from 'vitest'

import { checkCustomRole } from '../custom-roles'
import { capabilitiesOfRole } from '../definition'

import {
    assignmentScopeApplies,
    effectivePermissions,
    isPermissionAllowedAtScope,
    normalizeRoleScope,
    permissionsAllowedAtScope,
    roleScopeOfKind,
    scopeKindOfRoleScope,
} from './custom-role-scope'

describe('custom role scopes (FEAT-112)', () => {
    it('maps the product global scope to the stored platform kind', () => {
        expect(scopeKindOfRoleScope('global')).toBe('platform')
        expect(scopeKindOfRoleScope('project')).toBe('project')
        expect(scopeKindOfRoleScope('group')).toBe('group')
        expect(roleScopeOfKind('platform')).toBe('global')
        expect(roleScopeOfKind('group')).toBe('group')
        expect(roleScopeOfKind('service')).toBeNull()
        expect(normalizeRoleScope('platform')).toBe('global')
        expect(normalizeRoleScope('group')).toBe('group')
        expect(normalizeRoleScope('nonsense')).toBeNull()
    })

    it('keeps platform-admin capabilities out of every resource scope', () => {
        expect(isPermissionAllowedAtScope('user:delete', 'global')).toBe(true)
        expect(isPermissionAllowedAtScope('user:delete', 'project')).toBe(false)
        expect(isPermissionAllowedAtScope('user:delete', 'group')).toBe(false)
        expect(isPermissionAllowedAtScope('role:assign', 'project')).toBe(false)
        expect(isPermissionAllowedAtScope('settings:manage', 'node')).toBe(
            false
        )
        expect(isPermissionAllowedAtScope('service:deploy', 'project')).toBe(
            true
        )
        expect(isPermissionAllowedAtScope('service:deploy', 'group')).toBe(true)
        expect(isPermissionAllowedAtScope('node:operate', 'group')).toBe(false)
        expect(
            isPermissionAllowedAtScope('service:deploy', 'environment')
        ).toBe(true)
        expect(
            isPermissionAllowedAtScope('project:delete', 'environment')
        ).toBe(false)
        expect(isPermissionAllowedAtScope('node:operate', 'node')).toBe(true)
    })

    it('intersects a permission list with what the scope may hold', () => {
        expect(
            permissionsAllowedAtScope(
                ['service:deploy', 'user:delete', 'project:read'],
                'environment'
            )
        ).toEqual(['project:read', 'service:deploy'])
    })

    it('refuses a scope-illegal permission when a custom role is validated', () => {
        expect(
            checkCustomRole({
                draft: {
                    name: 'project-owner',
                    scope: 'project',
                    permissions: ['user:delete'],
                },
                // Even a superAdmin cannot put the platform capability on a project role.
                actorPermissions: capabilitiesOfRole('superAdmin'),
            })
        ).toMatchObject({
            ok: false,
            reason: 'scope-not-allowed',
            permission: 'user:delete',
        })
    })
})

describe('assignment scope', () => {
    it('lets a global grant apply everywhere and no other kind cross a boundary', () => {
        expect(
            assignmentScopeApplies(
                { kind: 'platform' },
                { kind: 'project', id: 'p1' }
            )
        ).toBe(true)
        expect(
            assignmentScopeApplies(
                { kind: 'project', id: 'p1' },
                { kind: 'project', id: 'p1' }
            )
        ).toBe(true)
        expect(
            assignmentScopeApplies(
                { kind: 'project', id: 'p1' },
                { kind: 'project', id: 'p2' }
            )
        ).toBe(false)
        expect(
            assignmentScopeApplies(
                { kind: 'project', id: 'p1' },
                { kind: 'platform' }
            )
        ).toBe(false)
    })
})

describe('effectivePermissions', () => {
    it('merges built-in and custom grants at the requested scope', () => {
        const effective = effectivePermissions({
            requested: { kind: 'project', id: 'p1' },
            builtIn: ['project:read'],
            grants: [
                {
                    role: 'release-manager',
                    roleScope: 'project',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'allow',
                    permissions: ['service:deploy'],
                },
            ],
        })

        expect(effective.builtIn).toEqual(['project:read'])
        expect(effective.custom).toEqual(['service:deploy'])
        expect([...effective.permissions].sort()).toEqual([
            'project:read',
            'service:deploy',
        ])
        expect(effective.sources).toEqual(['release-manager@project:p1'])
    })

    it('intersects a grant with the requested scope before granting it', () => {
        const effective = effectivePermissions({
            requested: { kind: 'environment', id: 'e1' },
            grants: [
                {
                    role: 'misconfigured',
                    roleScope: 'global',
                    scope: { kind: 'platform' },
                    effect: 'allow',
                    permissions: ['user:delete', 'service:deploy'],
                },
            ],
        })

        expect(effective.permissions).toEqual(['service:deploy'])
        expect(effective.permissions).not.toContain('user:delete')
    })

    it('lets a deny subtract an allow, including a built-in grant', () => {
        const effective = effectivePermissions({
            requested: { kind: 'project', id: 'p1' },
            builtIn: ['project:read', 'service:deploy'],
            grants: [
                {
                    role: 'no-deploy',
                    roleScope: 'project',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'deny',
                    permissions: ['service:deploy'],
                },
            ],
        })

        expect(effective.denied).toEqual(['service:deploy'])
        expect(effective.permissions).toEqual(['project:read'])
    })

    it('ignores a grant at another resource', () => {
        const effective = effectivePermissions({
            requested: { kind: 'project', id: 'p1' },
            grants: [
                {
                    role: 'other-project',
                    roleScope: 'project',
                    scope: { kind: 'project', id: 'p2' },
                    effect: 'allow',
                    permissions: ['service:deploy'],
                },
            ],
        })

        expect(effective.permissions).toEqual([])
        expect(effective.sources).toEqual([])
    })
})
