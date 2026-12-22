import { afterEach, describe, expect, it } from 'vitest'

import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
} from '@deployer/schema/global/identity/index'
import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import { appConfig } from '@deployer/schema/global/platform/app-config'

import {
    actorCeilingStore,
    roleTableStore,
} from '../access-policy/access-policy'
import { loadRoleCatalogue } from '../role-catalogue.loader'

import {
    clearRoleSnapshot,
    effectivePermissionsAtScope,
    installRoleSnapshot,
} from './role-catalog'

type Row = Record<string, unknown>
type Handler = Row[] | ((fields: readonly string[]) => Row[] | Promise<Row[]>)

function fakeDb(config: Map<object, Handler>) {
    const select = (fields?: unknown) => {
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
    }
    return { select } as never
}

const platformRole = (name: string, permissions: string[]): Row => ({
    name,
    permissions,
    scope: 'platform',
})

describe('role-catalog conditioned assignments and node selector enforcement', () => {
    afterEach(() => {
        clearRoleSnapshot()
    })

    it('evaluates conditions fail-closed in roleTableStore (owner available, env/ip need explicit facts)', async () => {
        installRoleSnapshot(
            1,
            [
                {
                    name: 'project-role',
                    permissions: ['service:deploy', 'project:read'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-owner',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'allow',
                    condition: {
                        kind: 'owner',
                        params: { ownerId: 'u1' },
                    },
                },
                {
                    id: 'g-env',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p2' },
                    effect: 'allow',
                    condition: {
                        kind: 'environment',
                        params: { kind: 'production' },
                    },
                },
                {
                    id: 'g-ip',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p3' },
                    effect: 'allow',
                    condition: {
                        kind: 'ip',
                        params: { ip: '10.0.0.1' },
                    },
                },
            ]
        )
        const store = roleTableStore()
        const owner = await store.capabilities(
            { id: 'u1', role: 'user' },
            { kind: 'project', id: 'p1' }
        )
        expect(owner.permissions).toContain('service:deploy')
        const other = await store.capabilities(
            { id: 'u2', role: 'user' },
            { kind: 'project', id: 'p1' }
        )
        expect(other.permissions).toEqual([])
        // Environment/IP facts are unavailable in the synchronous gate: fail closed.
        expect(
            (
                await store.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'project', id: 'p2' }
                )
            ).permissions
        ).toEqual([])
        expect(
            (
                await store.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'project', id: 'p3' }
                )
            ).permissions
        ).toEqual([])

        // actorCeilingStore wraps the same decision and never re-adds a conditioned grant.
        const capped = actorCeilingStore(store)
        expect(
            (
                await capped.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'project', id: 'p2' }
                )
            ).permissions
        ).toEqual([])
    })

    it('evaluates conditions against explicit facts and fails closed for legacy notEnvironment without facts', () => {
        installRoleSnapshot(
            1,
            [
                {
                    name: 'project-role',
                    permissions: ['service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-env',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'allow',
                    condition: {
                        kind: 'environment',
                        params: { kind: 'production' },
                    },
                },
            ]
        )
        expect(
            effectivePermissionsAtScope('u1', { kind: 'project', id: 'p1' }, [])
                .permissions
        ).toEqual([])
        expect(
            effectivePermissionsAtScope(
                'u1',
                { kind: 'project', id: 'p1' },
                [],
                { environmentKind: 'production' }
            ).permissions
        ).toEqual(['service:deploy'])

        installRoleSnapshot(
            2,
            [
                {
                    name: 'project-role',
                    permissions: ['service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-legacy-env',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'allow',
                    condition: { notEnvironment: ['production'] },
                },
            ]
        )
        expect(
            effectivePermissionsAtScope('u1', { kind: 'project', id: 'p1' }, [])
                .permissions
        ).toEqual([])
    })

    it('keeps deny-first for conditioned denies in roleTableStore', async () => {
        installRoleSnapshot(
            2,
            [
                {
                    name: 'project-role',
                    permissions: ['service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-allow',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'allow',
                },
                {
                    id: 'g-deny',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'project-role',
                    scope: { kind: 'project', id: 'p1' },
                    effect: 'deny',
                    condition: {
                        kind: 'unknown',
                        params: { rawKind: 'geo' },
                    },
                },
            ]
        )
        const capabilities = await roleTableStore().capabilities(
            { id: 'u1', role: 'user' },
            { kind: 'project', id: 'p1' }
        )
        expect(capabilities.permissions).toEqual([])
    })

    it('loads conditioned grants and expands active node selectors against cluster_nodes', async () => {
        const db = fakeDb(
            new Map<object, Handler>([
                [authzEpoch, [{ value: 5 }]],
                [roles, [platformRole('viewer', ['project:read'])]],
                [
                    authzRoles,
                    [
                        {
                            id: 'r1',
                            name: 'project-role',
                            scopeKind: 'project',
                            permissions: ['service:deploy'],
                            resourceId: 'p1',
                        },
                        {
                            id: 'r2',
                            name: 'node-operators',
                            scopeKind: 'node',
                            permissions: ['node:read'],
                            resourceId: null,
                        },
                    ],
                ],
                [
                    appConfig,
                    (fields) =>
                        fields.includes('key')
                            ? [
                                  {
                                      key: 'authz.mode.user',
                                      value: 'enforce',
                                  },
                              ]
                            : [],
                ],
                [
                    authzGrants,
                    [
                        {
                            id: 'g1',
                            subjectType: 'user',
                            subjectId: 'u1',
                            scopeType: 'project',
                            scopeId: 'p1',
                            scopeSelector: null,
                            effect: 'allow',
                            roleId: 'r1',
                            conditionJson: null,
                            conditionKind: 'owner',
                            conditionParams: { ownerId: 'u1' },
                            conditionReason: null,
                        },
                        {
                            id: 'g2',
                            subjectType: 'user',
                            subjectId: 'u1',
                            scopeType: 'node_selector',
                            scopeId: null,
                            scopeSelector: { region: 'eu' },
                            effect: 'allow',
                            roleId: 'r2',
                            conditionJson: null,
                            conditionKind: null,
                            conditionParams: null,
                            conditionReason: null,
                        },
                    ],
                ],
                [
                    clusterNodes,
                    [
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
                ],
                [authMfaPolicy, []],
            ])
        )

        const catalogue = await loadRoleCatalogue(db)
        expect(catalogue.epoch).toBe(5)
        expect(catalogue.violations).toBeUndefined()
        expect(catalogue.assignments).toEqual([
            expect.objectContaining({
                id: 'g1',
                role: 'project-role',
                scope: { kind: 'project', id: 'p1' },
                condition: { kind: 'owner', params: { ownerId: 'u1' } },
            }),
            expect.objectContaining({
                id: 'g2:n1',
                role: 'node-operators',
                scope: { kind: 'node', id: 'n1' },
            }),
        ])

        installRoleSnapshot(
            catalogue.epoch,
            catalogue.roles,
            catalogue.assignments
        )
        const store = roleTableStore()
        expect(
            (
                await store.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'project', id: 'p1' }
                )
            ).permissions
        ).toContain('service:deploy')
        expect(
            (
                await store.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'node', id: 'n1' }
                )
            ).permissions
        ).toContain('node:read')
        expect(
            (
                await store.capabilities(
                    { id: 'u1', role: 'user' },
                    { kind: 'node', id: 'n2' }
                )
            ).permissions
        ).toEqual([])
    })

    it('loads platform and organisation MFA policy rows into separate snapshot layers', async () => {
        const platformUpdatedAt = new Date('2026-12-10T12:00:00Z')
        const orgUpdatedAt = new Date('2026-12-11T12:00:00Z')
        const db = fakeDb(
            new Map<object, Handler>([
                [authzEpoch, [{ value: 7 }]],
                [roles, [platformRole('viewer', ['project:read'])]],
                [authzRoles, []],
                [authzGrants, []],
                [clusterNodes, []],
                [appConfig, []],
                [
                    authMfaPolicy,
                    [
                        {
                            id: 'platform',
                            organizationId: null,
                            enabled: true,
                            factor: 'passkey',
                            roles: ['operator'],
                            projects: [],
                            updatedBy: 'platform-actor',
                            updatedAt: platformUpdatedAt,
                        },
                        {
                            id: 'org:org-1',
                            organizationId: 'org-1',
                            enabled: true,
                            factor: 'totp',
                            roles: ['owner'],
                            projects: ['p-1'],
                            updatedBy: 'org-actor',
                            updatedAt: orgUpdatedAt,
                        },
                        {
                            id: 'org:org-2',
                            organizationId: 'org-2',
                            enabled: false,
                            factor: 'bogus',
                            roles: [],
                            projects: [],
                            updatedBy: null,
                            updatedAt: orgUpdatedAt,
                        },
                    ],
                ],
            ])
        )

        const catalogue = await loadRoleCatalogue(db)
        expect(catalogue.mfaPolicy).toEqual({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
            updatedBy: 'platform-actor',
            updatedAt: platformUpdatedAt,
        })
        expect(catalogue.mfaOrganizationPolicies).toEqual({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['owner'],
                projects: ['p-1'],
                updatedBy: 'org-actor',
                updatedAt: orgUpdatedAt,
            },
            'org-2': {
                enabled: false,
                factor: 'either',
                roles: [],
                projects: [],
                updatedBy: null,
                updatedAt: orgUpdatedAt,
            },
        })
    })

    it('omits node_selector grants fail-closed with a typed violation when cluster_nodes fails', async () => {
        const db = fakeDb(
            new Map<object, Handler>([
                [authzEpoch, [{ value: 6 }]],
                [roles, []],
                [
                    authzRoles,
                    [
                        {
                            id: 'r2',
                            name: 'node-operators',
                            scopeKind: 'node',
                            permissions: ['node:read'],
                            resourceId: null,
                        },
                    ],
                ],
                [appConfig, []],
                [
                    authzGrants,
                    [
                        {
                            id: 'g2',
                            subjectType: 'user',
                            subjectId: 'u1',
                            scopeType: 'node_selector',
                            scopeId: null,
                            scopeSelector: { region: 'eu' },
                            effect: 'allow',
                            roleId: 'r2',
                            conditionKind: null,
                            conditionParams: null,
                            conditionReason: null,
                        },
                    ],
                ],
                [
                    clusterNodes,
                    () => {
                        throw new Error('relation cluster_nodes missing')
                    },
                ],
                [authMfaPolicy, []],
            ])
        )

        const catalogue = await loadRoleCatalogue(db)
        expect(catalogue.assignments).toEqual([])
        expect(catalogue.violations).toEqual([
            {
                code: 'node_selector_unresolved',
                permission: null,
                grantId: 'g2',
                dependency: 'node_inventory',
                detail: expect.stringContaining('cluster_nodes'),
            },
        ])
    })
})
