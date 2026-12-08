import { describe, expect, it } from 'vitest'

import {
    GROUP_ROLE_ORDER,
    GROUP_ROLE_RANK,
    canAssignGroupRole,
    groupRoleToProjectRole,
    highestGroupRole,
    isGroupRole,
    resolveGroupEffectiveAccess,
    type GroupChainNode,
    type GroupGrantRecord,
} from './group-access'

const chain: readonly GroupChainNode[] = [
    { id: 'group-1' },
    { id: 'group-2' },
    { id: 'root' },
]

const grant = (
    overrides: Partial<GroupGrantRecord> & Pick<GroupGrantRecord, 'id'>
): GroupGrantRecord => ({
    groupId: 'group-1',
    subjectType: 'user',
    subjectId: 'user-1',
    role: 'viewer',
    ...overrides,
})

describe('group access', () => {
    it('resolves a direct grant on the group itself', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [grant({ id: 'grant-1', role: 'developer' })],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBe('developer')
        expect(access.entries).toEqual([
            {
                grantId: 'grant-1',
                sourceGroupId: 'group-1',
                role: 'developer',
                subjectType: 'user',
                subjectId: 'user-1',
                inherited: false,
            },
        ])
    })

    it('inherits a grant held on an ancestor group', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [
                grant({
                    id: 'grant-ancestor',
                    groupId: 'group-2',
                    role: 'maintainer',
                }),
            ],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBe('maintainer')
        expect(access.entries).toEqual([
            {
                grantId: 'grant-ancestor',
                sourceGroupId: 'group-2',
                role: 'maintainer',
                subjectType: 'user',
                subjectId: 'user-1',
                inherited: true,
            },
        ])
    })

    it('takes the highest role among all matching grants', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [
                grant({ id: 'grant-viewer', role: 'viewer' }),
                grant({
                    id: 'grant-dev',
                    groupId: 'group-2',
                    role: 'developer',
                }),
                grant({ id: 'grant-owner', groupId: 'root', role: 'owner' }),
            ],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBe('owner')
        expect(access.entries).toHaveLength(3)
    })

    it('matches a role subject only when the user holds that role', () => {
        const grants: readonly GroupGrantRecord[] = [
            grant({
                id: 'grant-team',
                subjectType: 'role',
                subjectId: 'platform-admin',
                role: 'developer',
            }),
        ]

        const matched = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants,
            subject: { userId: 'user-1', roleNames: ['platform-admin'] },
        })
        expect(matched.role).toBe('developer')

        const unmatched = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants,
            subject: { userId: 'user-1', roleNames: ['viewer'] },
        })
        expect(unmatched.role).toBeNull()
        expect(unmatched.entries).toEqual([])
    })

    it('ignores a grant addressed to another user', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [
                grant({
                    id: 'grant-other',
                    subjectId: 'user-2',
                    role: 'owner',
                }),
            ],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBeNull()
        expect(access.entries).toEqual([])
    })

    it('ignores a grant outside the chain', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [
                grant({
                    id: 'grant-sibling',
                    groupId: 'sibling',
                    role: 'owner',
                }),
                grant({
                    id: 'grant-descendant',
                    groupId: 'group-1',
                    role: 'maintainer',
                }),
            ],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBe('maintainer')
        expect(access.entries.map((entry) => entry.grantId)).toEqual([
            'grant-descendant',
        ])
    })

    it('adds an implicit owner entry for a chain node the user owns', () => {
        const ownedChain: readonly GroupChainNode[] = [
            { id: 'group-1' },
            { id: 'group-2' },
            { id: 'root', ownerId: 'user-1' },
        ]

        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain: ownedChain,
            grants: [grant({ id: 'grant-viewer', role: 'viewer' })],
            subject: { userId: 'user-1' },
        })

        expect(access.role).toBe('owner')
        expect(access.entries).toEqual([
            {
                grantId: 'grant-viewer',
                sourceGroupId: 'group-1',
                role: 'viewer',
                subjectType: 'user',
                subjectId: 'user-1',
                inherited: false,
            },
            {
                grantId: 'owner:root',
                sourceGroupId: 'root',
                role: 'owner',
                subjectType: 'user',
                subjectId: 'user-1',
                inherited: true,
            },
        ])
    })

    it('orders entries nearest first, then strongest first, then by grant id', () => {
        const access = resolveGroupEffectiveAccess({
            groupId: 'group-1',
            chain,
            grants: [
                grant({ id: 'grant-z', role: 'viewer' }),
                grant({ id: 'grant-y', role: 'maintainer' }),
                grant({ id: 'grant-b', groupId: 'group-2', role: 'viewer' }),
                grant({ id: 'grant-a', groupId: 'group-2', role: 'viewer' }),
                grant({ id: 'grant-root', groupId: 'root', role: 'owner' }),
            ],
            subject: { userId: 'user-1' },
        })

        expect(access.entries.map((entry) => entry.grantId)).toEqual([
            'grant-y',
            'grant-z',
            'grant-a',
            'grant-b',
            'grant-root',
        ])
    })

    it('exposes the monotone role ladder', () => {
        expect(GROUP_ROLE_ORDER).toEqual([
            'viewer',
            'developer',
            'maintainer',
            'owner',
        ])
        expect(GROUP_ROLE_RANK.viewer).toBeLessThan(GROUP_ROLE_RANK.developer)
        expect(GROUP_ROLE_RANK.developer).toBeLessThan(
            GROUP_ROLE_RANK.maintainer
        )
        expect(GROUP_ROLE_RANK.maintainer).toBeLessThan(GROUP_ROLE_RANK.owner)
        expect(isGroupRole('owner')).toBe(true)
        expect(isGroupRole('admin')).toBe(false)
        expect(highestGroupRole([])).toBeNull()
        expect(highestGroupRole(['viewer', 'owner', 'developer'])).toBe('owner')
        expect(groupRoleToProjectRole('owner')).toBe('owner')
        expect(groupRoleToProjectRole('maintainer')).toBe('maintainer')
        expect(groupRoleToProjectRole('developer')).toBe('deployer')
        expect(groupRoleToProjectRole('viewer')).toBe('member')
    })

    it('refuses a grant above the actor and allows equal or lower', () => {
        expect(canAssignGroupRole('owner', 'owner')).toBe(true)
        expect(canAssignGroupRole('maintainer', 'owner')).toBe(false)
        expect(canAssignGroupRole('maintainer', 'maintainer')).toBe(true)
        expect(canAssignGroupRole('maintainer', 'developer')).toBe(true)
        expect(canAssignGroupRole('viewer', 'developer')).toBe(false)
        expect(canAssignGroupRole(null, 'viewer')).toBe(false)
    })
})
