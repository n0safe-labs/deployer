import { describe, expect, it } from 'vitest'

import { ForbiddenError, ValidationError } from '@n0safe-labs/errors'

import { projectRules, type ProjectRole } from './project.entity'

/** A project owned by somebody else, so collaborator roles decide. */
const project = { id: 'p1', ownerId: 'owner-user' }
const actor = 'actor'

const asCollaborator = (role: ProjectRole, userId = `user-${role}`) => ({
    role,
    userId,
})

describe('projectRules — the role vocabulary', () => {
    /**
     * The regression this file exists for. The service used to gate on `"admin"`
     * and `"developer"`, neither of which the permission builder defines — so
     * `allowedRoles.includes(role)` never matched and a `maintainer` or `deployer`
     * was denied every operation on a project they had been invited to.
     */
    it('does not know the roles that only ever existed in the service layer', () => {
        expect(projectRules.isRole('admin')).toBe(false)
        expect(projectRules.isRole('developer')).toBe(false)
    })

    it('knows every role the permission builder defines', () => {
        expect([...projectRules.roles]).toEqual([
            'owner',
            'maintainer',
            'deployer',
            'member',
        ])
    })
})

describe('projectRules.assertAccess', () => {
    /** A maintainer must be able to manage a project — the bug locked them out. */
    it('lets a maintainer manage and administer', () => {
        expect(
            projectRules.assertAccess(
                project,
                actor,
                asCollaborator('maintainer'),
                'manage'
            )
        ).toBe('maintainer')
        expect(
            projectRules.assertAccess(
                project,
                actor,
                asCollaborator('maintainer'),
                'admin'
            )
        ).toBe('maintainer')
    })

    /** A deployer ships, but must not reconfigure the project. */
    it('lets a deployer deploy but not manage', () => {
        expect(
            projectRules.assertAccess(
                project,
                actor,
                asCollaborator('deployer'),
                'deploy'
            )
        ).toBe('deployer')
        expect(() =>
            projectRules.assertAccess(
                project,
                actor,
                asCollaborator('deployer'),
                'manage'
            )
        ).toThrow(ForbiddenError)
    })

    /** A viewer reads and nothing else. */
    it('lets a viewer read only', () => {
        expect(
            projectRules.assertAccess(
                project,
                actor,
                asCollaborator('member'),
                'read'
            )
        ).toBe('member')
        for (const access of ['deploy', 'manage', 'admin'] as const) {
            expect(() =>
                projectRules.assertAccess(
                    project,
                    actor,
                    asCollaborator('member'),
                    access
                )
            ).toThrow(ForbiddenError)
        }
    })

    /**
     * Ownership is a property of the row, not of a membership record: an owner
     * with no collaborator row must still have full access.
     */
    it('gives the owner full access with no collaborator record', () => {
        for (const access of ['read', 'deploy', 'manage', 'admin'] as const) {
            expect(
                projectRules.assertAccess(project, 'owner-user', null, access)
            ).toBe('owner')
        }
    })

    /** A stranger has no role, so nothing is allowed. */
    it('refuses a caller with no membership at all', () => {
        expect(() =>
            projectRules.assertAccess(project, actor, null, 'read')
        ).toThrow(ForbiddenError)
    })
})

describe('projectRules — ownership is not transferable through the membership API', () => {
    it('refuses to delete unless the caller is the owner', () => {
        expect(() => {
            projectRules.assertCanDelete(project, 'owner-user')
        }).not.toThrow()
        expect(() => {
            projectRules.assertCanDelete(project, actor)
        }).toThrow(ForbiddenError)
    })

    it("refuses to edit or remove the owner's membership", () => {
        expect(() => {
            projectRules.assertNotOwnerMembership(
                asCollaborator('owner'),
                project.ownerId,
                'modify'
            )
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertNotOwnerMembership(
                asCollaborator('maintainer'),
                project.ownerId,
                'modify'
            )
        }).not.toThrow()
        // A legacy invite could store the owner's user id under a lower role;
        // the PROJECT row still makes them the owner.
        expect(() => {
            projectRules.assertNotOwnerMembership(
                asCollaborator('maintainer', project.ownerId),
                project.ownerId,
                'modify'
            )
        }).toThrow(ForbiddenError)
    })

    it('refuses to grant ownership via a role patch', () => {
        expect(() => {
            projectRules.assertNotOwnerGrant('owner')
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertNotOwnerGrant('maintainer')
        }).not.toThrow()
        expect(() => {
            projectRules.assertNotOwnerGrant(undefined)
        }).not.toThrow()
    })

    it('never lets a member grant a role at or above their own', () => {
        // Authority only flows DOWN: owner → maintainer is fine…
        expect(projectRules.assertCanGrant('owner', 'maintainer')).toBe(
            'maintainer'
        )
        expect(projectRules.assertCanGrant('maintainer', 'deployer')).toBe(
            'deployer'
        )
        // …but a maintainer cannot mint another maintainer, and nobody can mint
        // an owner (assertNotOwnerGrant runs first).
        expect(() => {
            projectRules.assertCanGrant('maintainer', 'maintainer')
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertCanGrant('deployer', 'deployer')
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertCanGrant('owner', 'owner')
        }).toThrow(ForbiddenError)
    })
})

describe('projectRules.assertOutranks', () => {
    it('lets the owner act on every role below it, but not the owner row', () => {
        expect(() => {
            projectRules.assertOutranks(
                'owner',
                { role: 'maintainer' },
                'remove'
            )
        }).not.toThrow()
        expect(() => {
            projectRules.assertOutranks('owner', { role: 'owner' }, 'remove')
        }).toThrow(ForbiddenError)
    })

    it('refuses an actor acting on an equal-or-higher role', () => {
        expect(() => {
            projectRules.assertOutranks(
                'maintainer',
                { role: 'maintainer' },
                'remove'
            )
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertOutranks(
                'maintainer',
                { role: 'owner' },
                'modify'
            )
        }).toThrow(ForbiddenError)
        expect(() => {
            projectRules.assertOutranks(
                'maintainer',
                { role: 'deployer' },
                'modify'
            )
        }).not.toThrow()
    })
})

describe('projectRules.assertRoleIsAssignable', () => {
    // `assertRoleIsAssignable` is an ASSERTION function (`asserts role is ProjectRole`).
    // TS2775 ("Assertions require every name in the call target to be declared with an
    // explicit type annotation") fires when such a function is reached through a
    // property access inside an un-annotated arrow. Binding it to an explicitly typed
    // local satisfies the rule and keeps the runtime call identical.
    const assertRoleIsAssignable: (
        role: string
    ) => asserts role is ProjectRole = projectRules.assertRoleIsAssignable

    it('rejects a role the platform does not define', () => {
        expect(() => {
            assertRoleIsAssignable('admin')
        }).toThrow(ValidationError)
    })

    it('accepts every defined role', () => {
        for (const role of projectRules.roles) {
            expect(() => {
                assertRoleIsAssignable(role)
            }).not.toThrow()
        }
    })
})
