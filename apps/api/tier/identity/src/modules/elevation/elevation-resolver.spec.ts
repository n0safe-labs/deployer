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

import { permissionSnapshotReader } from '../authz/permission-resolver.service'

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

function dbWith(grants: Row[]): never {
    return fakeDb(
        new Map<object, Handler>([
            [authzEpoch, [{ value: 1 }]],
            [roles, [{ name: 'user', permissions: [] }]],
            [authzRoles, []],
            [user, [{ role: 'user' }]],
            [authzGrants, grants],
            [clusterNodes, []],
            [groupGrants, []],
            [groups, []],
            [projects, []],
        ])
    )
}

const expiresAt = new Date('2026-12-22T12:00:00.000Z')

const elevationGrant = (overrides: Row = {}): Row => ({
    id: 'elev-grant-1',
    subjectId: 'u1',
    roleId: null,
    permissions: ['container:exec'],
    effect: 'allow',
    scopeType: 'project',
    scopeId: 'p1',
    scopeSelector: null,
    source: 'elevation',
    revokedAt: null,
    expiresAt,
    notBefore: new Date('2026-12-22T11:00:00.000Z'),
    conditionJson: null,
    conditionKind: null,
    conditionParams: null,
    conditionReason: null,
    ...overrides,
})

const request = {
    subjectId: 'u1',
    scope: project('p1'),
    lineage: [project('p1'), platform],
    permission: 'container:exec' as const,
}

describe('elevation grant resolver enforcement', () => {
    it('allows the source=elevation grant before expiresAt and refuses it at/after expiry', async () => {
        const reader = permissionSnapshotReader(dbWith([elevationGrant()]))
        const snapshot = await reader.read('u1')
        expect(snapshot.grants).toEqual([
            expect.objectContaining({
                id: 'elev-grant-1:container:exec',
                subjectId: 'u1',
                effect: 'allow',
                target: { kind: 'permission', permission: 'container:exec' },
                scope: project('p1'),
                expiresAt: expiresAt.getTime(),
            }),
        ])
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })

        const live = await resolver.decide({
            ...request,
            facts: { now: expiresAt.getTime() - 1 },
        })
        expect(live).toMatchObject({
            allowed: true,
            code: 'allowed',
            ruleIds: ['elev-grant-1:container:exec'],
        })

        const atExpiry = await resolver.decide({
            ...request,
            facts: { now: expiresAt.getTime() },
        })
        expect(atExpiry).toMatchObject({ allowed: false, code: 'expired' })

        const afterExpiry = await resolver.decide({
            ...request,
            facts: { now: expiresAt.getTime() + 1_000 },
        })
        expect(afterExpiry.allowed).toBe(false)
    })

    it('stops seeing the grant after it is revoked', async () => {
        const reader = permissionSnapshotReader(
            dbWith([
                elevationGrant({
                    revokedAt: new Date('2026-12-22T11:30:00.000Z'),
                }),
            ])
        )
        const snapshot = await reader.read('u1')
        expect(snapshot.grants).toEqual([])
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        const decision = await resolver.decide({
            ...request,
            facts: { now: new Date('2026-12-22T11:31:00.000Z').getTime() },
        })
        expect(decision.allowed).toBe(false)
        expect(decision.code).toBe('no-grant')
    })
})
