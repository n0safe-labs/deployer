import { describe, expect, it } from 'vitest'

import { SYSTEM_ROLES_TABLE } from './definition'
import {
    canAdministerUsers,
    isPlatformAdministrator,
    platformRoleRank,
    refuseAdminAction,
    refuseRoleGrant,
} from './hierarchy'
import { roleTable } from './roles'

/**
 * The hierarchy matrix, stated as a table so a missing cell is visible.
 *
 * These are the two decisions the platform makes about an account and a role. Every admin surface (Better Auth's
 * `/admin/*`, the identity service's user rules) reads them, so a regression here is a privilege escalation there.
 */
describe('platformRoleRank', () => {
    it.each([
        ['superAdmin', 3],
        ['admin', 2],
        ['operator', 1],
        ['viewer', 0],
        // The baseline account role, declared in the catalog so a fresh row can be named: it ranks below every
        // platform role and therefore administers nobody.
        ['user', -1],
        // A project role is declared too, with its project-scope rank; the hierarchy only ever consults platform
        // actors, which `refuseAdminAction` checks first.
        ['member', 0],
        ['owner', 3],
        ['', -1],
        [null, -1],
        [undefined, -1],
        ['root', -1],
    ])('ranks %s as %i', (role, rank) => {
        expect(platformRoleRank(role)).toBe(rank)
    })
})

describe('canAdministerUsers', () => {
    it('accepts exactly the roles that hold a user write capability', () => {
        expect(isPlatformAdministrator('superAdmin')).toBe(true)
        expect(isPlatformAdministrator('admin')).toBe(true)
    })

    it('refuses read-only grants, so an auditor cannot ban or re-role', () => {
        for (const role of ['operator', 'viewer', 'user', null, undefined]) {
            expect(isPlatformAdministrator(role)).toBe(false)
        }
        expect(canAdministerUsers(['user:list', 'user:get'])).toBe(false)
    })

    /**
     * `P1-23`: the old rule was the role-name set `{superAdmin, admin}`, so no custom role could ever administer users
     * however much the API granted it. A capability answers for itself.
     */
    it('administers from capabilities, not from the name', () => {
        expect(canAdministerUsers(['user:set-role'])).toBe(true)
        expect(canAdministerUsers(new Set(['user:ban']))).toBe(true)
        expect(canAdministerUsers([])).toBe(false)

        const table = roleTable(
            [
                ...Object.values(SYSTEM_ROLES_TABLE),
                {
                    name: 'support',
                    scope: 'platform',
                    rank: 1,
                    permissions: ['user:list', 'user:ban'],
                },
            ],
            { system: false }
        )
        expect(isPlatformAdministrator('support', table)).toBe(true)
        expect(isPlatformAdministrator('support')).toBe(false)
    })
})

describe('refuseAdminAction', () => {
    it.each([
        // actor, target, allowed
        ['superAdmin', 'superAdmin', true],
        ['superAdmin', 'admin', true],
        ['superAdmin', 'user', true],
        ['superAdmin', null, true],
        ['admin', 'operator', true],
        ['admin', 'viewer', true],
        ['admin', 'user', true],
        ['admin', null, true],
        ['admin', 'admin', false],
        ['admin', 'superAdmin', false],
        ['operator', 'viewer', false],
        ['viewer', 'user', false],
        ['user', 'user', false],
        [null, 'user', false],
    ])('actor %s acting on %s is %s', (actorRole, targetRole, allowed) => {
        const refusal = refuseAdminAction({ actorRole, targetRole })

        if (allowed) expect(refusal).toBeNull()
        else expect(refusal).not.toBeNull()
    })

    it('names the reason, and says peership is not permission', () => {
        expect(
            refuseAdminAction({ actorRole: 'admin', targetRole: 'admin' })
        ).toMatchObject({
            reason: 'outranked',
            actorRole: 'admin',
            targetRole: 'admin',
        })
        expect(
            refuseAdminAction({ actorRole: 'admin', targetRole: 'admin' })
                ?.message
        ).toMatch(/may not act on an account whose role is admin/)
    })

    it('refuses a plain account as the actor regardless of the target', () => {
        expect(
            refuseAdminAction({ actorRole: 'user', targetRole: 'viewer' })
        ).toMatchObject({
            reason: 'not-an-administrator',
        })
    })
})

describe('refuseRoleGrant', () => {
    it.each([
        // actor, granted, allowed
        ['superAdmin', 'superAdmin', true],
        ['superAdmin', 'admin', true],
        ['superAdmin', 'user', true],
        ['admin', 'operator', true],
        ['admin', 'viewer', true],
        ['admin', null, true],
        ['admin', 'admin', false],
        ['admin', 'superAdmin', false],
        ['operator', 'viewer', false],
        ['viewer', 'viewer', false],
        ['user', 'viewer', false],
        [null, 'superAdmin', false],
    ])('actor %s granting %s is %s', (actorRole, grantedRole, allowed) => {
        const refusal = refuseRoleGrant({ actorRole, grantedRole })

        if (allowed) expect(refusal).toBeNull()
        else expect(refusal).not.toBeNull()
    })

    it('forbids an admin from minting another admin or a superAdmin', () => {
        expect(
            refuseRoleGrant({ actorRole: 'admin', grantedRole: 'admin' })
                ?.reason
        ).toBe('not-grantable')
        expect(
            refuseRoleGrant({ actorRole: 'admin', grantedRole: 'superAdmin' })
                ?.message
        ).toBe('only a superAdmin may grant the superAdmin role')
    })

    it('treats an unset role as a no-op rather than a grant', () => {
        expect(
            refuseRoleGrant({ actorRole: 'admin', grantedRole: null })
        ).toBeNull()
    })
})
