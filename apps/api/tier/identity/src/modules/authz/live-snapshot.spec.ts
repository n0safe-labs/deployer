import { describe, expect, it } from 'vitest'

import { PermissionResolver } from '@deployer/auth/permissions'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
    user,
} from '@deployer/schema/global/identity/index'
import { projects } from '@deployer/schema/global/project/deployment'
import { groupGrants, groups } from '@deployer/schema/global/project/group'

import { permissionSnapshotReader } from './permission-resolver.service'

type Row = Record<string, unknown>
type Handler = Row[] | ((keys: readonly string[]) => Row[])

function fakeDb(config: Map<object, Handler>): never {
    return {
        select(fields?: unknown) {
            const keys =
                fields !== null && typeof fields === 'object'
                    ? Object.keys(fields)
                    : []
            let table: object | undefined
            const query = {
                from(next: object) {
                    table = next
                    return query
                },
                leftJoin() {
                    return query
                },
                innerJoin() {
                    return query
                },
                where() {
                    return query
                },
                orderBy() {
                    return query
                },
                limit() {
                    return query
                },
                then(
                    resolve: (value: Row[]) => unknown,
                    reject?: (reason: unknown) => unknown
                ) {
                    const handler = table === undefined ? [] : config.get(table)
                    try {
                        const value =
                            typeof handler === 'function'
                                ? handler(keys)
                                : (handler ?? [])
                        return Promise.resolve(value).then(resolve, reject)
                    } catch (error) {
                        return Promise.reject(
                            error instanceof Error
                                ? error
                                : new Error(String(error))
                        ).then(resolve, reject)
                    }
                },
            }
            return query
        },
    } as never
}

const platform = { kind: 'platform' } as const
const project = (id: string) => ({ kind: 'project' as const, id })
const node = (id: string) => ({ kind: 'node' as const, id })

function dbWith(
    overrides: Partial<{
        roles: Row[]
        authzRoles: Row[]
        authzGrants: Row[]
        user: Row[]
        clusterNodes: Row[] | (() => never)
        groupGrants: Row[]
        groups: Row[]
        projects: Row[]
        epoch: number
    }> = {}
): never {
    return fakeDb(
        new Map<object, Handler>([
            [authzEpoch, [{ value: overrides.epoch ?? 1 }]],
            [roles, overrides.roles ?? [{ name: 'user', permissions: [] }]],
            [authzRoles, overrides.authzRoles ?? []],
            [user, overrides.user ?? [{ role: 'user' }]],
            [authzGrants, overrides.authzGrants ?? []],
            [clusterNodes, overrides.clusterNodes ?? []],
            [groupGrants, overrides.groupGrants ?? []],
            [groups, overrides.groups ?? []],
            [projects, overrides.projects ?? []],
        ])
    )
}

const grant = (overrides: Row = {}): Row => ({
    id: 'g1',
    subjectId: 'u1',
    roleId: 'r1',
    permissions: null,
    effect: 'allow',
    scopeType: 'project',
    scopeId: 'p1',
    scopeSelector: null,
    revokedAt: null,
    expiresAt: null,
    notBefore: null,
    conditionJson: null,
    conditionKind: null,
    conditionParams: null,
    conditionReason: null,
    ...overrides,
})

const roleRow = (overrides: Row = {}): Row => ({
    id: 'r1',
    name: 'release-manager',
    permissions: ['service:deploy'],
    scopeKind: 'project',
    resourceId: 'p1',
    ...overrides,
})

describe('permissionSnapshotReader live grants', () => {
    it('evaluates typed conditions through PermissionResolverService with request facts', async () => {
        const db = dbWith({
            authzRoles: [roleRow()],
            authzGrants: [
                grant({
                    id: 'g-cidr',
                    conditionJson: {
                        kind: 'cidr',
                        cidr: '10.0.0.0/8',
                    },
                }),
            ],
        })
        const reader = permissionSnapshotReader(db)
        const snapshot = await reader.read('u1')
        expect(snapshot.grants).toEqual([
            expect.objectContaining({
                id: 'g-cidr',
                scope: project('p1'),
                condition: {
                    kind: 'cidr',
                    params: { cidr: '10.0.0.0/8' },
                },
            }),
        ])
        const resolver = new PermissionResolver(reader)
        const request = {
            subjectId: 'u1',
            scope: project('p1'),
            lineage: [project('p1'), platform],
        }
        expect(
            (
                await resolver.decide({
                    ...request,
                    permission: 'service:deploy',
                    facts: { now: 1_000, ip: '10.1.2.3' },
                })
            ).allowed
        ).toBe(true)
        expect(
            await resolver.decide({
                ...request,
                permission: 'service:deploy',
                facts: { now: 1_000 },
            })
        ).toMatchObject({
            allowed: false,
            conditionRefusal: 'client_ip_unavailable',
        })
        expect(
            await resolver.capabilities({
                ...request,
                facts: { now: 1_000 },
            })
        ).toEqual([])
    })

    it('reads condition params from the typed sibling row and fails closed on unknown kinds', async () => {
        const db = dbWith({
            authzRoles: [roleRow()],
            authzGrants: [
                grant({
                    id: 'g-sibling',
                    conditionKind: 'owner',
                    conditionParams: { ownerId: 'u1' },
                    conditionReason: 'owner only',
                }),
                grant({
                    id: 'g-unknown',
                    scopeId: 'p2',
                    conditionJson: { kind: 'geo', region: 'eu' },
                }),
            ],
        })
        const snapshot = await permissionSnapshotReader(db).read('u1')
        expect(
            snapshot.grants.find((entry) => entry.id === 'g-sibling')?.condition
        ).toEqual({ kind: 'owner', params: { ownerId: 'u1' } })
        expect(
            snapshot.grants.find((entry) => entry.id === 'g-unknown')?.condition
        ).toMatchObject({ kind: 'unknown' })
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        expect(
            (
                await resolver.decide({
                    subjectId: 'u1',
                    scope: project('p2'),
                    lineage: [project('p2'), platform],
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(false)
        expect(
            (
                await resolver.decide({
                    subjectId: 'u1',
                    scope: project('p1'),
                    lineage: [project('p1'), platform],
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(true)
    })

    it('expands node_selector grants to matching active nodes only', async () => {
        const db = dbWith({
            authzRoles: [
                roleRow({
                    id: 'r-node',
                    name: 'node-ops',
                    permissions: ['node:read'],
                    scopeKind: 'node',
                    resourceId: null,
                }),
            ],
            authzGrants: [
                grant({
                    id: 'g-selector',
                    roleId: 'r-node',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: { region: 'eu' },
                }),
            ],
            clusterNodes: [
                {
                    nodeId: 'n1',
                    labels: { region: 'eu' },
                    status: 'active',
                    healthy: true,
                },
                {
                    nodeId: 'n2',
                    labels: { region: 'us' },
                    status: 'active',
                    healthy: true,
                },
                {
                    nodeId: 'n3',
                    labels: { region: 'eu' },
                    status: 'revoked',
                    healthy: true,
                },
                {
                    nodeId: 'n4',
                    labels: { region: 'eu' },
                    status: 'active',
                    healthy: false,
                },
            ],
        })
        const snapshot = await permissionSnapshotReader(db).read('u1')
        expect(snapshot.violations).toBeUndefined()
        expect(snapshot.grants).toEqual([
            expect.objectContaining({
                id: 'g-selector:n1',
                target: { kind: 'role', role: 'node-ops' },
                scope: node('n1'),
            }),
        ])
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        for (const [nodeId, allowed] of [
            ['n1', true],
            ['n2', false],
            ['n3', false],
            ['n4', false],
        ] as const) {
            expect(
                (
                    await resolver.decide({
                        subjectId: 'u1',
                        scope: node(nodeId),
                        lineage: [node(nodeId), platform],
                        permission: 'node:read',
                        facts: { now: 1_000 },
                    })
                ).allowed
            ).toBe(allowed)
        }
    })

    it('fails closed and exposes node_selector_unresolved when node inventory fails or matches nothing', async () => {
        const role = roleRow({
            id: 'r-node',
            name: 'node-ops',
            permissions: ['node:read'],
            scopeKind: 'node',
            resourceId: null,
        })
        const selectorGrant = grant({
            id: 'g-selector',
            roleId: 'r-node',
            scopeType: 'node_selector',
            scopeId: null,
            scopeSelector: { region: 'eu' },
        })
        const broken = dbWith({
            authzRoles: [role],
            authzGrants: [selectorGrant],
            clusterNodes: () => {
                throw new Error('relation cluster_nodes does not exist')
            },
        })
        const failedSnapshot = await permissionSnapshotReader(broken).read('u1')
        expect(failedSnapshot.grants).toEqual([])
        expect(failedSnapshot.violations).toEqual([
            {
                code: 'node_selector_unresolved',
                permission: null,
                grantId: 'g-selector',
                dependency: 'node_inventory',
                detail: expect.stringContaining('cluster_nodes'),
            },
        ])
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(failedSnapshot),
        })
        const decision = await resolver.decide({
            subjectId: 'u1',
            scope: node('n1'),
            lineage: [node('n1'), platform],
            permission: 'node:read',
            facts: { now: 1_000 },
        })
        expect(decision.allowed).toBe(false)
        expect(decision.violations).toEqual(failedSnapshot.violations)

        const noMatchDb = dbWith({
            authzRoles: [role],
            authzGrants: [selectorGrant],
            clusterNodes: [
                {
                    nodeId: 'n1',
                    labels: { region: 'us' },
                    status: 'active',
                    healthy: true,
                },
            ],
        })
        const noMatch = await permissionSnapshotReader(noMatchDb).read('u1')
        expect(noMatch.grants).toEqual([])
        expect(noMatch.violations?.[0]).toMatchObject({
            code: 'node_selector_unresolved',
            dependency: 'node_inventory',
            grantId: 'g-selector',
        })
    })
})

describe('permissionSnapshotReader group grants folding', () => {
    const group = (overrides: Row = {}): Row => ({
        id: 'root',
        parentId: null,
        projectId: 'p1',
        organizationId: 'org1',
        ...overrides,
    })
    const groupGrantRow = (overrides: Row = {}): Row => ({
        grantId: 'gg1',
        groupId: 'root',
        role: 'developer',
        subjectType: 'user',
        subjectId: 'u1',
        groupName: 'Platform',
        ...overrides,
    })
    const projectRow = (id: string, organizationId = 'org1') => ({
        id,
        organizationId,
    })

    it('folds user and role-subject grants onto project/group scopes conforming to tenant and project', async () => {
        const db = dbWith({
            user: [{ role: 'operator' }],
            authzRoles: [
                roleRow({
                    id: 'r-op',
                    name: 'operator',
                    permissions: ['audit:read'],
                    scopeKind: 'platform',
                    resourceId: null,
                }),
            ],
            authzGrants: [
                grant({
                    id: 'g-op',
                    roleId: 'r-op',
                    scopeType: 'platform',
                    scopeId: null,
                }),
            ],
            groups: [
                group({ id: 'root', projectId: 'p1' }),
                group({
                    id: 'child',
                    parentId: 'root',
                    projectId: null,
                }),
                group({ id: 'root2', projectId: 'p2' }),
            ],
            projects: [projectRow('p1'), projectRow('p2')],
            groupGrants: [
                groupGrantRow({
                    grantId: 'gg-root',
                    groupId: 'root',
                    role: 'developer',
                }),
                groupGrantRow({
                    grantId: 'gg-child',
                    groupId: 'child',
                    role: 'maintainer',
                }),
                groupGrantRow({
                    grantId: 'gg-role',
                    groupId: 'root',
                    subjectType: 'role',
                    subjectId: 'operator',
                    role: 'owner',
                }),
                groupGrantRow({
                    grantId: 'gg-invalid-role',
                    groupId: 'root',
                    role: 'admin',
                }),
            ],
        })
        const snapshot = await permissionSnapshotReader(db).read('u1')
        const ids = snapshot.grants.map((entry) => entry.id)
        expect(ids).toContain('g-op')
        for (const prefix of [
            'group:gg-root:group:root:',
            'group:gg-root:project:p1:',
            'group:gg-child:group:child:',
            'group:gg-role:group:root:',
            'group:gg-role:project:p1:',
        ]) {
            expect(ids.some((id) => id.startsWith(prefix))).toBe(true)
        }
        expect(ids.some((id) => id.includes('gg-invalid-role'))).toBe(false)
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        const allowedAtProject = await resolver.decide({
            subjectId: 'u1',
            scope: project('p1'),
            lineage: [project('p1'), platform],
            permission: 'service:deploy',
            facts: { now: 1_000 },
        })
        expect(allowedAtProject.allowed).toBe(true)
        // Role-subject owner grant maps onto project:delete at p1.
        expect(
            (
                await resolver.decide({
                    subjectId: 'u1',
                    scope: project('p1'),
                    lineage: [project('p1'), platform],
                    permission: 'project:delete',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(true)
        // A child-group grant does not widen to the project scope.
        const childOnlyDb = dbWith({
            groups: [
                group({ id: 'root', projectId: 'p1' }),
                group({ id: 'child', parentId: 'root', projectId: null }),
            ],
            projects: [projectRow('p1')],
            groupGrants: [
                groupGrantRow({
                    grantId: 'gg-child',
                    groupId: 'child',
                    role: 'maintainer',
                }),
            ],
        })
        const childSnapshot =
            await permissionSnapshotReader(childOnlyDb).read('u1')
        const childResolver = new PermissionResolver({
            read: () => Promise.resolve(childSnapshot),
        })
        expect(
            (
                await childResolver.decide({
                    subjectId: 'u1',
                    scope: project('p1'),
                    lineage: [project('p1'), platform],
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(false)
        expect(
            (
                await childResolver.decide({
                    subjectId: 'u1',
                    scope: { kind: 'group', id: 'child' },
                    lineage: [
                        { kind: 'group', id: 'child' },
                        { kind: 'group', id: 'root' },
                        project('p1'),
                        platform,
                    ],
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(true)
        // Foreign project at the same id-independent scope is never granted.
        expect(
            (
                await resolver.decide({
                    subjectId: 'u1',
                    scope: project('p2'),
                    lineage: [project('p2'), platform],
                    permission: 'service:deploy',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(false)
    })

    it('skips cross-tenant, cycle, depth-exceeded and missing-group grants fail-closed', async () => {
        const deepGroups = Array.from({ length: 9 }, (_, index) => ({
            id: `d${String(index)}`,
            parentId: index === 8 ? null : `d${String(index + 1)}`,
            projectId: index === 8 ? 'p1' : null,
            organizationId: 'org1',
        }))
        const db = dbWith({
            groups: [
                group({
                    id: 'foreign',
                    projectId: 'p1',
                    organizationId: 'org2',
                }),
                group({ id: 'cycle-a', parentId: 'cycle-b', projectId: null }),
                group({ id: 'cycle-b', parentId: 'cycle-a', projectId: null }),
                ...deepGroups,
            ],
            projects: [projectRow('p1', 'org1')],
            groupGrants: [
                groupGrantRow({
                    grantId: 'gg-foreign',
                    groupId: 'foreign',
                    role: 'owner',
                }),
                groupGrantRow({
                    grantId: 'gg-cycle',
                    groupId: 'cycle-a',
                    role: 'owner',
                }),
                groupGrantRow({
                    grantId: 'gg-deep',
                    groupId: 'd0',
                    role: 'owner',
                }),
                groupGrantRow({
                    grantId: 'gg-missing',
                    groupId: 'ghost',
                    role: 'owner',
                }),
            ],
        })
        const snapshot = await permissionSnapshotReader(db).read('u1')
        expect(
            snapshot.grants.filter((entry) => entry.id.includes('group:'))
        ).toEqual([])
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        expect(
            (
                await resolver.decide({
                    subjectId: 'u1',
                    scope: project('p1'),
                    lineage: [project('p1'), platform],
                    permission: 'project:delete',
                    facts: { now: 1_000 },
                })
            ).allowed
        ).toBe(false)
    })
})
