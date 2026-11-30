import { describe, expect, it } from 'vitest'

import {
    isProjectRole,
    isReadOnlyProjectRole,
    resolveProjectRole,
} from './project-role.rules'

describe('resolveProjectRole', () => {
    it('resolves ownership before the collaborator list', () => {
        expect(
            resolveProjectRole({
                ownerId: 'user-1',
                userId: 'user-1',
                collaborators: [],
            })
        ).toBe('owner')
    })

    it('reads a collaborator role for a non-owner', () => {
        expect(
            resolveProjectRole({
                ownerId: 'user-1',
                userId: 'user-2',
                collaborators: [{ userId: 'user-2', role: 'maintainer' }],
            })
        ).toBe('maintainer')
    })

    it('answers null for a non-member, an unknown role and no session', () => {
        expect(
            resolveProjectRole({
                ownerId: 'user-1',
                userId: 'user-3',
                collaborators: [{ userId: 'user-2', role: 'maintainer' }],
            })
        ).toBeNull()
        expect(
            resolveProjectRole({
                ownerId: 'user-1',
                userId: 'user-2',
                collaborators: [{ userId: 'user-2', role: 'wizard' }],
            })
        ).toBeNull()
        expect(
            resolveProjectRole({
                ownerId: 'user-1',
                userId: null,
                collaborators: [{ userId: 'user-2', role: 'maintainer' }],
            })
        ).toBeNull()
    })
})

describe('project role guards', () => {
    it('only accepts the declared project roles', () => {
        expect(isProjectRole('viewer')).toBe(false)
        expect(isProjectRole('member')).toBe(true)
    })

    it('treats member as the read-only role', () => {
        expect(isReadOnlyProjectRole('member')).toBe(true)
        expect(isReadOnlyProjectRole('deployer')).toBe(false)
        expect(isReadOnlyProjectRole(null)).toBe(false)
    })
})
