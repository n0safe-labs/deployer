import { describe, expect, it } from 'vitest'

import { EMPTY_TREE, type GroupNode } from '../../core/types'

import {
    GROUP_ROLE_LABEL,
    directGrantRows,
    grantSource,
    groupRoleLabel,
    inheritedGrantRows,
    subjectLabel,
} from './types'

import type { GroupGrantView } from '../../hooks/access-store'

function grant(overrides: Partial<GroupGrantView> = {}): GroupGrantView {
    return {
        id: 'grant-1',
        groupId: 'group-1',
        subjectType: 'user',
        subjectId: 'user-1',
        role: 'viewer',
        createdBy: 'admin-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function group(overrides: Partial<GroupNode> = {}): GroupNode {
    return {
        id: 'group-1',
        parentId: null,
        slug: 'platform',
        name: 'Platform',
        description: '',
        projectId: null,
        reserved: false,
        ...overrides,
    }
}

describe('group role labels', () => {
    it('names the four fixed roles, and no access for null', () => {
        expect(GROUP_ROLE_LABEL).toEqual({
            viewer: 'Viewer',
            developer: 'Developer',
            maintainer: 'Maintainer',
            owner: 'Owner',
        })
        expect(groupRoleLabel('owner')).toBe('Owner')
        expect(groupRoleLabel(null)).toBe('No access')
    })
})

describe('grant rows', () => {
    it('keeps direct grants as direct rows', () => {
        const rows = directGrantRows([
            grant(),
            grant({ id: 'grant-2', subjectType: 'role', subjectId: 'admin' }),
        ])
        expect(rows).toEqual([
            {
                id: 'grant-1',
                subjectType: 'user',
                subjectId: 'user-1',
                role: 'viewer',
                inherited: false,
                sourceGroupId: 'group-1',
                sourcePath: '',
            },
            {
                id: 'grant-2',
                subjectType: 'role',
                subjectId: 'admin',
                role: 'viewer',
                inherited: false,
                sourceGroupId: 'group-1',
                sourcePath: '',
            },
        ])
    })

    it('keeps only inherited entries and carries their source', () => {
        const rows = inheritedGrantRows([
            {
                grantId: 'grant-1',
                sourceGroupId: 'group-1',
                sourcePath: 'Platform',
                subjectType: 'user',
                subjectId: 'user-1',
                role: 'developer',
                inherited: false,
            },
            {
                grantId: 'grant-2',
                sourceGroupId: 'root',
                sourcePath: 'Company / Platform',
                subjectType: 'role',
                subjectId: 'admin',
                role: 'owner',
                inherited: true,
            },
        ])
        expect(rows).toEqual([
            {
                id: 'grant-2',
                subjectType: 'role',
                subjectId: 'admin',
                role: 'owner',
                inherited: true,
                sourceGroupId: 'root',
                sourcePath: 'Company / Platform',
            },
        ])
    })
})

describe('labels', () => {
    const people = new Map([['user-1', { label: 'Ada Lovelace' }]])
    const roles = new Map([['admin', { label: 'Platform admin' }]])

    it('prefers the person or role label and falls back to the id', () => {
        expect(
            subjectLabel(
                { subjectType: 'user', subjectId: 'user-1' },
                people,
                roles
            )
        ).toBe('Ada Lovelace')
        expect(
            subjectLabel(
                { subjectType: 'role', subjectId: 'admin' },
                people,
                roles
            )
        ).toBe('Platform admin')
        expect(
            subjectLabel(
                { subjectType: 'user', subjectId: 'gone' },
                people,
                roles
            )
        ).toBe('gone')
    })
})

describe('grant source', () => {
    const state = {
        ...EMPTY_TREE,
        groups: [
            group(),
            group({ id: 'group-2', parentId: 'group-1', slug: 'api' }),
        ],
    }

    it('names the source group and links to its Access tab', () => {
        expect(
            grantSource(state, {
                sourceGroupId: 'group-1',
                sourcePath: 'Platform',
            })
        ).toEqual({
            name: 'Platform',
            path: 'Platform',
            href: '/groups/platform?tab=access',
        })
    })

    it('falls back to the reported path when the group is not in the tree', () => {
        expect(
            grantSource(state, {
                sourceGroupId: 'unknown',
                sourcePath: 'Company / Platform / API',
            })
        ).toEqual({
            name: 'API',
            path: 'Company / Platform / API',
            href: null,
        })
    })
})
