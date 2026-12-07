import { describe, expect, it } from 'vitest'

import {
    addGrant,
    changeGrant,
    changeGrantProblem,
    describeEnvKinds,
    effectiveAccess,
    explainPermission,
    grantProblem,
    grantReach,
    grantsFor,
    normalizeEnvKinds,
    offeredRoles,
    permissionsByResource,
    removeGrant,
    removeGrantProblem,
    subjectsWithAccess,
    type AccessRole,
    type GrantDraft,
    type GroupGrant,
    type PermissionSource,
} from './access'
import { EMPTY_TREE, type TreeState } from './types'

/**
 * The tree:
 *
 *   root                     (company)
 *   ├── shop                 (a project; top level)   service: web
 *   │   └── api                                       service: gateway
 *   └── docs
 */
const tree: TreeState = {
    ...EMPTY_TREE,
    groups: [
        {
            id: 'root',
            parentId: null,
            slug: 'acme',
            name: 'Acme',
            description: '',
            projectId: null,
            reserved: false,
        },
        {
            id: 'shop',
            parentId: 'root',
            slug: 'shop',
            name: 'Shop',
            description: '',
            projectId: 'p1',
            reserved: false,
        },
        {
            id: 'api',
            parentId: 'shop',
            slug: 'api',
            name: 'API',
            description: '',
            projectId: null,
            reserved: false,
        },
        {
            id: 'docs',
            parentId: 'root',
            slug: 'docs',
            name: 'Docs',
            description: '',
            projectId: null,
            reserved: false,
        },
    ],
    services: [
        {
            id: 'web',
            groupId: 'shop',
            slug: 'web',
            name: 'Web',
            projectId: null,
        },
        {
            id: 'gateway',
            groupId: 'api',
            slug: 'gateway',
            name: 'Gateway',
            projectId: null,
        },
    ],
}

const roles: AccessRole[] = [
    {
        id: 'r-owner',
        name: 'owner',
        label: 'Owner',
        rank: 100,
        scope: 'project',
        permissions: ['group:manage', 'service:deploy', 'service:read'],
    },
    {
        id: 'r-deployer',
        name: 'deployer',
        label: 'Deployer',
        rank: 50,
        scope: 'project',
        permissions: ['service:deploy', 'service:read'],
    },
    {
        id: 'r-viewer',
        name: 'viewer',
        label: 'Viewer',
        rank: 10,
        scope: 'service',
        permissions: ['service:read'],
    },
    {
        id: 'r-admin',
        name: 'platform-admin',
        label: 'Platform admin',
        rank: 200,
        scope: 'platform',
        permissions: ['platform:manage'],
    },
]

const ada = { kind: 'user', id: 'u1', label: 'Ada' } as const
const bo = { kind: 'user', id: 'u2', label: 'Bo' } as const
const ops = { kind: 'team', id: 't1', label: 'Ops' } as const

const g1: GroupGrant = {
    id: 'g1',
    groupId: 'root',
    subject: ada,
    roleId: 'r-viewer',
    applyToSubtree: true,
    envKinds: null,
    createdAt: '2026-01-01',
}
const g2: GroupGrant = {
    id: 'g2',
    groupId: 'shop',
    subject: ada,
    roleId: 'r-deployer',
    applyToSubtree: true,
    envKinds: ['staging', 'development'],
    createdAt: '2026-01-02',
}
const g3: GroupGrant = {
    id: 'g3',
    groupId: 'shop',
    subject: bo,
    roleId: 'r-owner',
    applyToSubtree: false,
    envKinds: null,
    createdAt: '2026-01-03',
}
const g4: GroupGrant = {
    id: 'g4',
    groupId: 'api',
    subject: ada,
    roleId: 'r-deployer',
    applyToSubtree: true,
    envKinds: ['production'],
    createdAt: '2026-01-04',
}
const all = [g1, g2, g3, g4]

const ids = (list: { grant: GroupGrant }[]) =>
    list.map((entry) => entry.grant.id)
/** A permission's sources wrap a ProvenGrant, so the grant id is one level deeper. */
const sourceIds = (list: PermissionSource[]) =>
    list.map((entry) => entry.grant.grant.id)

describe('grantsFor', () => {
    it('lists the nearest group first and marks what is inherited', () => {
        const found = grantsFor(all, tree, 'api')
        expect(ids(found)).toEqual(['g4', 'g2', 'g1'])
        expect(found.map((entry) => entry.inherited)).toEqual([
            false,
            true,
            true,
        ])
        expect(found.map((entry) => entry.fromGroupId)).toEqual([
            'api',
            'shop',
            'root',
        ])
    })

    it('leaves out a grant on an ancestor that is limited to its own group', () => {
        expect(ids(grantsFor(all, tree, 'api'))).not.toContain('g3')
        expect(ids(grantsFor(all, tree, 'gateway'))).not.toContain('g3')
    })

    it('applies a this-group-only grant to the group and to its services directly', () => {
        expect(ids(grantsFor(all, tree, 'shop'))).toEqual(['g2', 'g3', 'g1'])
        expect(ids(grantsFor(all, tree, 'web'))).toEqual(['g2', 'g3', 'g1'])
    })

    it('does not reach a sibling group', () => {
        expect(ids(grantsFor(all, tree, 'docs'))).toEqual(['g1'])
    })

    it('treats a service like its group, and an unknown node as having none', () => {
        expect(ids(grantsFor(all, tree, 'gateway'))).toEqual(['g4', 'g2', 'g1'])
        expect(grantsFor(all, tree, 'nope')).toEqual([])
    })
})

describe('effectiveAccess', () => {
    it('unions permissions and keeps every grant that gives each one', () => {
        const access = effectiveAccess(all, roles, tree, 'api', 'u1')
        expect(access.permissions.map((entry) => entry.permission)).toEqual([
            'service:deploy',
            'service:read',
        ])
        const read = access.permissions.find(
            (entry) => entry.permission === 'service:read'
        )
        expect(sourceIds(read?.sources ?? [])).toEqual(['g4', 'g2', 'g1'])
    })

    it('limits a permission to the environment kinds of the grants that give it', () => {
        const access = effectiveAccess(all, roles, tree, 'api', 'u1')
        // deploy comes from g4 (production) and g2 (staging, development): three kinds, in order.
        expect(
            access.permissions.find(
                (entry) => entry.permission === 'service:deploy'
            )?.envKinds
        ).toEqual(['production', 'staging', 'development'])
        // read also comes from g1, which has no limit: it works everywhere.
        expect(
            access.permissions.find(
                (entry) => entry.permission === 'service:read'
            )?.envKinds
        ).toBeNull()
    })

    it('uses only the grants that reach the node', () => {
        const atShop = effectiveAccess(all, roles, tree, 'shop', 'u1')
        expect(
            atShop.permissions.find(
                (entry) => entry.permission === 'service:deploy'
            )?.envKinds
        ).toEqual(['staging', 'development'])
        expect(ids(atShop.grants)).toEqual(['g2', 'g1'])
    })

    it('honours the subtree flag: an owner limited to the group has nothing below it', () => {
        expect(
            effectiveAccess(all, roles, tree, 'shop', 'u2').permissions
        ).toHaveLength(3)
        expect(
            effectiveAccess(all, roles, tree, 'api', 'u2').permissions
        ).toEqual([])
        expect(
            effectiveAccess(all, roles, tree, 'gateway', 'u2').permissions
        ).toEqual([])
    })

    it('gives a person what their teams were given', () => {
        const teamGrant: GroupGrant = {
            id: 'g5',
            groupId: 'docs',
            subject: ops,
            roleId: 'r-owner',
            applyToSubtree: true,
            envKinds: null,
            createdAt: '2026-01-05',
        }
        const list = [...all, teamGrant]
        expect(
            effectiveAccess(list, roles, tree, 'docs', 'u1').permissions.map(
                (entry) => entry.permission
            )
        ).toEqual(['service:read'])
        const withTeam = effectiveAccess(list, roles, tree, 'docs', [
            'u1',
            't1',
        ])
        expect(withTeam.permissions.map((entry) => entry.permission)).toEqual([
            'group:manage',
            'service:deploy',
            'service:read',
        ])
        expect(
            withTeam.permissions.every((entry) => entry.envKinds === null)
        ).toBe(true)
    })

    it('skips a grant whose role no longer exists', () => {
        const orphan: GroupGrant = { ...g1, id: 'g9', roleId: 'gone' }
        expect(
            effectiveAccess([orphan], roles, tree, 'api', 'u1').permissions
        ).toEqual([])
    })

    it('has no access when nothing reaches the person', () => {
        expect(effectiveAccess(all, roles, tree, 'docs', 'u3')).toEqual({
            permissions: [],
            grants: [],
        })
    })
})

describe('explainPermission', () => {
    it('names the grants that give a permission, nearest first', () => {
        expect(
            sourceIds(
                explainPermission(
                    all,
                    roles,
                    tree,
                    'api',
                    'u1',
                    'service:deploy'
                )
            )
        ).toEqual(['g4', 'g2'])
        expect(
            explainPermission(
                all,
                roles,
                tree,
                'api',
                'u1',
                'service:deploy'
            ).map((entry) => entry.grant.inherited)
        ).toEqual([false, true])
    })

    it('is empty for a permission the person does not hold', () => {
        expect(
            explainPermission(all, roles, tree, 'api', 'u1', 'group:manage')
        ).toEqual([])
    })
})

describe('environment kinds', () => {
    it('normalises: ordered, no repeats, all four is unlimited', () => {
        expect(normalizeEnvKinds(['staging', 'production', 'staging'])).toEqual(
            ['production', 'staging']
        )
        expect(
            normalizeEnvKinds([
                'custom',
                'development',
                'staging',
                'production',
            ])
        ).toBeNull()
        expect(normalizeEnvKinds(null)).toBeNull()
        expect(normalizeEnvKinds([])).toEqual([])
    })

    it('says it in words', () => {
        expect(describeEnvKinds(null)).toBe('All environments')
        expect(describeEnvKinds(['staging', 'development'])).toBe(
            'Staging, Development'
        )
    })
})

describe('problems and reducers', () => {
    const draft: GrantDraft = {
        groupId: 'docs',
        subject: bo,
        roleId: 'r-deployer',
        applyToSubtree: true,
        envKinds: null,
    }

    it('accepts a good grant and adds it with the draft fields', () => {
        expect(grantProblem(all, tree, roles, draft)).toBeNull()
        const next = addGrant(all, tree, roles, draft, '2026-02-01')
        expect(next).toHaveLength(5)
        expect(next[4]).toMatchObject({
            groupId: 'docs',
            roleId: 'r-deployer',
            envKinds: null,
            createdAt: '2026-02-01',
        })
    })

    it('stores all four kinds as unlimited', () => {
        const next = addGrant(all, tree, roles, {
            ...draft,
            envKinds: ['production', 'staging', 'development', 'custom'],
        })
        expect(next[4]?.envKinds).toBeNull()
    })

    it('refuses the same person and role twice in one group, but allows it elsewhere', () => {
        const same: GrantDraft = {
            groupId: 'shop',
            subject: ada,
            roleId: 'r-deployer',
            applyToSubtree: false,
            envKinds: null,
        }
        expect(grantProblem(all, tree, roles, same)).toBe(
            'Ada already has this role in this group.'
        )
        expect(addGrant(all, tree, roles, same)).toBe(all)
        expect(
            grantProblem(all, tree, roles, { ...same, groupId: 'docs' })
        ).toBeNull()
        expect(
            grantProblem(all, tree, roles, { ...same, roleId: 'r-viewer' })
        ).toBeNull()
    })

    it('refuses a role that is not offered on a group, an unknown role, and an empty limit', () => {
        expect(
            grantProblem(all, tree, roles, { ...draft, roleId: 'r-admin' })
        ).toBe('Platform admin cannot be given on a group.')
        expect(
            grantProblem(all, tree, roles, { ...draft, roleId: 'zzz' })
        ).toBe('Choose a role.')
        expect(
            grantProblem(all, tree, roles, { ...draft, envKinds: [] })
        ).toMatch(/at least one kind/)
        expect(
            grantProblem(all, tree, roles, {
                ...draft,
                subject: { kind: 'user', id: '', label: '' },
            })
        ).toBe('Choose a person or a team.')
        expect(
            grantProblem(all, tree, roles, { ...draft, groupId: 'zzz' })
        ).toBe('Choose a group.')
    })

    it('keeps the last owner of a top-level group', () => {
        // shop sits directly under the company root, so it is top level; Bo is its only owner.
        expect(removeGrantProblem(all, tree, roles, 'g3')).toMatch(/last owner/)
        expect(removeGrant(all, tree, roles, 'g3')).toBe(all)
        expect(
            changeGrantProblem(all, tree, roles, 'g3', { roleId: 'r-viewer' })
        ).toMatch(/last owner/)
        expect(
            changeGrant(all, tree, roles, 'g3', { roleId: 'r-viewer' })
        ).toBe(all)
        // limiting the owner to some environments means they no longer count as an owner everywhere.
        expect(
            changeGrantProblem(all, tree, roles, 'g3', {
                envKinds: ['staging'],
            })
        ).toMatch(/last owner/)
    })

    it('lets an owner go once another owner exists, and anywhere that is not top level', () => {
        const second: GroupGrant = { ...g3, id: 'g6', subject: ada }
        const two = [...all, second]
        expect(removeGrantProblem(two, tree, roles, 'g3')).toBeNull()
        expect(
            removeGrant(two, tree, roles, 'g3').map((entry) => entry.id)
        ).toEqual(['g1', 'g2', 'g4', 'g6'])
        const deep: GroupGrant = { ...g3, id: 'g7', groupId: 'api' }
        expect(removeGrantProblem([...all, deep], tree, roles, 'g7')).toBeNull()
    })

    it('changes a grant in place and normalises the limit', () => {
        const next = changeGrant(all, tree, roles, 'g1', {
            applyToSubtree: false,
            envKinds: ['production', 'staging', 'development', 'custom'],
        })
        expect(next.find((entry) => entry.id === 'g1')).toMatchObject({
            applyToSubtree: false,
            envKinds: null,
        })
        expect(
            changeGrant(all, tree, roles, 'g1', { roleId: 'r-deployer' }).find(
                (entry) => entry.id === 'g1'
            )?.roleId
        ).toBe('r-deployer')
    })

    it('refuses a change that makes a duplicate', () => {
        const extra: GroupGrant = { ...g2, id: 'g8', roleId: 'r-viewer' }
        expect(
            changeGrantProblem([...all, extra], tree, roles, 'g8', {
                roleId: 'r-deployer',
            })
        ).toBe('Ada already has this role in this group.')
    })
})

describe('reach and listings', () => {
    it('counts the permissions of the role and the services it covers', () => {
        expect(
            grantReach(tree, roles, {
                groupId: 'shop',
                roleId: 'r-deployer',
                applyToSubtree: true,
            })
        ).toEqual({ permissions: 2, services: 2 })
        expect(
            grantReach(tree, roles, {
                groupId: 'shop',
                roleId: 'r-deployer',
                applyToSubtree: false,
            })
        ).toEqual({ permissions: 2, services: 1 })
        expect(
            grantReach(tree, roles, {
                groupId: 'root',
                roleId: 'r-owner',
                applyToSubtree: true,
            })
        ).toEqual({ permissions: 3, services: 2 })
    })

    it('offers only the roles that fit a group, highest rank first', () => {
        expect(offeredRoles(roles).map((role) => role.id)).toEqual([
            'r-owner',
            'r-deployer',
            'r-viewer',
        ])
    })

    it('groups permissions by resource', () => {
        expect(
            permissionsByResource([
                'service:read',
                'group:manage',
                'service:deploy',
            ])
        ).toEqual([
            { resource: 'group', permissions: ['group:manage'] },
            {
                resource: 'service',
                permissions: ['service:deploy', 'service:read'],
            },
        ])
    })

    it('lists each person or team with access once', () => {
        expect(
            subjectsWithAccess(all, tree, 'api').map((subject) => subject.id)
        ).toEqual(['u1'])
        expect(
            subjectsWithAccess(all, tree, 'shop').map((subject) => subject.id)
        ).toEqual(['u1', 'u2'])
    })
})
