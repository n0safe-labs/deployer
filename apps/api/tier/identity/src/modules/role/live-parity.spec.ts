import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    Actor,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import type { GrantCondition } from '@deployer/auth/authz'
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
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PermissionResolverService } from '../authz/permission-resolver.service'
import { permissionSnapshotReader } from '../authz/permission-resolver.service'

import { ProjectAccessService } from './project-access.service'
import { RoleRepository } from './role.repository'
import { RoleService } from './role.service'

import type { GroupGrantRecord, SubjectGrantRow } from './role.repository'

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

const subjectGrant = (
    overrides: Partial<SubjectGrantRow> = {}
): SubjectGrantRow => ({
    id: 'grant-1',
    roleId: 'r1',
    roleName: 'release-manager',
    roleScope: 'project',
    permissions: ['service:deploy'],
    scope: 'project',
    scopeId: 'p1',
    effect: 'allow',
    expiresAt: null,
    notBefore: null,
    condition: null,
    createdAt: new Date('2026-12-08T00:00:00Z'),
    ...overrides,
})

function roleRepo(input: {
    grants?: readonly SubjectGrantRow[]
    groupGrants?: readonly GroupGrantRecord[]
    rootGroupId?: string | null
    nodeInventory?:
        | {
              readonly ok: true
              readonly nodes: readonly {
                  readonly nodeId: string
                  readonly labels: Readonly<Record<string, string>> | null
              }[]
          }
        | { readonly ok: false; readonly reason: string }
}) {
    return {
        userRole: () => Effect.succeed('user'),
        listSubjectGrants: () => Effect.succeed([...(input.grants ?? [])]),
        listSubjectGroupGrants: () =>
            Effect.succeed([...(input.groupGrants ?? [])]),
        listNodeInventory: () =>
            Effect.succeed(
                input.nodeInventory ?? { ok: true as const, nodes: [] }
            ),
        projectRootGroupId: () => Effect.succeed(input.rootGroupId ?? null),
        appendDecisions: () => Effect.void,
    }
}

const projectAccess = {
    projectPermissions: () => Effect.succeed([]),
    environmentProjectId: () => Effect.succeed('p1'),
}

async function explain(input: {
    repo: ReturnType<typeof roleRepo>
    scope: 'project' | 'node'
    scopeId: string
    permission: string
    requestIp?: string
}) {
    return Effect.runPromise(
        Effect.gen(function* () {
            const service = yield* RoleService
            return yield* service.effectiveExplain({
                subjectId: 'u1',
                scope: input.scope,
                scopeId: input.scopeId,
                permission: input.permission,
                ...(input.requestIp === undefined
                    ? {}
                    : { requestIp: input.requestIp }),
            })
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        RoleService,
                        new RoleService.live(
                            input.repo as unknown as RoleRepository['Service']
                        )
                    ),
                    Layer.succeed(
                        RoleRepository,
                        input.repo as unknown as RoleRepository['Service']
                    ),
                    Layer.succeed(CurrentActor, Actor.user('u1', 'viewer')),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(
                        ProjectAccessService,
                        projectAccess as unknown as ProjectAccessService['Service']
                    )
                )
            )
        )
    )
}

async function liveDecide(input: {
    db: never
    scope:
        typeof platform | ReturnType<typeof project> | ReturnType<typeof node>
    lineage: readonly unknown[]
    permission: string
    facts: {
        readonly now: number
        readonly ip?: string
        readonly environmentKind?: string
    }
}) {
    return Effect.runPromise(
        Effect.gen(function* () {
            const service = yield* PermissionResolverService
            return yield* service.decide({
                subjectId: 'u1',
                scope: input.scope,
                lineage: input.lineage,
                permission: input.permission,
                facts: input.facts,
            } as never)
        }).pipe(
            Effect.provide(
                Layer.succeed(
                    PermissionResolverService,
                    new PermissionResolverService.live(
                        permissionSnapshotReader(input.db)
                    )
                )
            )
        )
    )
}

const dbFor = (overrides: {
    authzRoles?: Row[]
    authzGrants?: Row[]
    clusterNodes?: Row[]
    groupGrants?: Row[]
    groups?: Row[]
    projects?: Row[]
}): never =>
    fakeDb(
        new Map<object, Handler>([
            [authzEpoch, [{ value: 1 }]],
            [roles, [{ name: 'user', permissions: [] }]],
            [authzRoles, overrides.authzRoles ?? []],
            [user, [{ role: 'user' }]],
            [authzGrants, overrides.authzGrants ?? []],
            [clusterNodes, overrides.clusterNodes ?? []],
            [groupGrants, overrides.groupGrants ?? []],
            [groups, overrides.groups ?? []],
            [projects, overrides.projects ?? []],
        ])
    )

describe('explain / simulate parity with live PermissionResolverService', () => {
    it('agrees on an IP-conditioned grant with matching, mismatching and missing requestIp', async () => {
        const condition: GrantCondition = {
            kind: 'ip',
            params: { ip: '10.0.0.9' },
        }
        const stored = { ...condition, reason: null }
        const db = dbFor({
            authzRoles: [
                {
                    id: 'r1',
                    name: 'release-manager',
                    permissions: ['service:deploy'],
                    scopeKind: 'project',
                    resourceId: 'p1',
                },
            ],
            authzGrants: [
                {
                    id: 'grant-1',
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
                    conditionJson: { kind: 'ip', ip: '10.0.0.9' },
                    conditionKind: null,
                    conditionParams: null,
                    conditionReason: null,
                },
            ],
        })
        const repo = roleRepo({
            grants: [
                subjectGrant({
                    condition: stored,
                }),
            ],
        })
        for (const [requestIp, expectedAllowed, expectedRefusal] of [
            [undefined, false, 'client_ip_unavailable'],
            ['10.0.0.9', true, null],
            ['10.0.0.8', false, 'condition-not-met'],
        ] as const) {
            const explained = await explain({
                repo,
                scope: 'project',
                scopeId: 'p1',
                permission: 'service:deploy',
                ...(requestIp === undefined ? {} : { requestIp }),
            })
            const live = await liveDecide({
                db,
                scope: project('p1'),
                lineage: [project('p1'), platform],
                permission: 'service:deploy',
                facts: {
                    now: Date.now(),
                    ...(requestIp === undefined ? {} : { ip: requestIp }),
                },
            })
            expect(explained.allowed).toBe(expectedAllowed)
            expect(live.allowed).toBe(expectedAllowed)
            expect(
                explained.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.conditionRefusal
            ).toBe(expectedRefusal)
            expect(live.conditionRefusal).toBe(expectedRefusal)
        }
    })

    it('agrees on folded group grants at project scope', async () => {
        const db = dbFor({
            groups: [
                {
                    id: 'root',
                    parentId: null,
                    projectId: 'p1',
                    organizationId: 'org1',
                },
            ],
            projects: [{ id: 'p1', organizationId: 'org1' }],
            groupGrants: [
                {
                    grantId: 'gg-root',
                    groupId: 'root',
                    groupName: 'Platform',
                    role: 'developer',
                    subjectType: 'user',
                    subjectId: 'u1',
                },
            ],
        })
        const repo = roleRepo({
            groupGrants: [
                {
                    grantId: 'gg-root',
                    groupId: 'root',
                    groupName: 'Platform',
                    role: 'developer',
                    subjectType: 'user',
                    subjectId: 'u1',
                },
            ],
            rootGroupId: 'root',
        })
        const explained = await explain({
            repo,
            scope: 'project',
            scopeId: 'p1',
            permission: 'service:deploy',
        })
        const live = await liveDecide({
            db,
            scope: project('p1'),
            lineage: [project('p1'), platform],
            permission: 'service:deploy',
            facts: { now: Date.now() },
        })
        expect(explained.allowed).toBe(true)
        expect(live.allowed).toBe(true)
        expect(explained.grants.some((entry) => entry.source === 'group')).toBe(
            true
        )
    })

    it('agrees on node_selector grants and inventory-unavailable fail-closed', async () => {
        const selector = { region: 'eu' }
        const db = dbFor({
            authzRoles: [
                {
                    id: 'r-node',
                    name: 'node-ops',
                    permissions: ['node:read'],
                    scopeKind: 'node',
                    resourceId: null,
                },
            ],
            authzGrants: [
                {
                    id: 'grant-selector',
                    subjectId: 'u1',
                    roleId: 'r-node',
                    permissions: null,
                    effect: 'allow',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: selector,
                    revokedAt: null,
                    expiresAt: null,
                    notBefore: null,
                    conditionJson: null,
                    conditionKind: null,
                    conditionParams: null,
                    conditionReason: null,
                },
            ],
            clusterNodes: [
                {
                    nodeId: 'node-eu',
                    labels: { region: 'eu' },
                    status: 'active',
                    healthy: true,
                },
            ],
        })
        const repo = roleRepo({
            grants: [
                subjectGrant({
                    id: 'grant-selector',
                    permissions: ['node:read'],
                    scope: 'node_selector',
                    scopeId: null,
                    scopeSelector: selector,
                }),
            ],
            nodeInventory: {
                ok: true,
                nodes: [{ nodeId: 'node-eu', labels: { region: 'eu' } }],
            },
        })
        const explained = await explain({
            repo,
            scope: 'node',
            scopeId: 'node-eu',
            permission: 'node:read',
        })
        const live = await liveDecide({
            db,
            scope: node('node-eu'),
            lineage: [node('node-eu'), platform],
            permission: 'node:read',
            facts: { now: Date.now() },
        })
        expect(explained.allowed).toBe(true)
        expect(live.allowed).toBe(true)

        const unavailableDb = dbFor({
            authzRoles: [
                {
                    id: 'r-node',
                    name: 'node-ops',
                    permissions: ['node:read'],
                    scopeKind: 'node',
                    resourceId: null,
                },
            ],
            authzGrants: [
                {
                    id: 'grant-selector',
                    subjectId: 'u1',
                    roleId: 'r-node',
                    permissions: null,
                    effect: 'allow',
                    scopeType: 'node_selector',
                    scopeId: null,
                    scopeSelector: selector,
                    revokedAt: null,
                    expiresAt: null,
                    notBefore: null,
                    conditionJson: null,
                    conditionKind: null,
                    conditionParams: null,
                    conditionReason: null,
                },
            ],
            clusterNodes: [],
        })
        const unavailableRepo = roleRepo({
            grants: [
                subjectGrant({
                    id: 'grant-selector',
                    permissions: ['node:read'],
                    scope: 'node_selector',
                    scopeId: null,
                    scopeSelector: selector,
                }),
            ],
            nodeInventory: {
                ok: false,
                reason: 'relation cluster_nodes does not exist',
            },
        })
        const explainedUnavailable = await explain({
            repo: unavailableRepo,
            scope: 'node',
            scopeId: 'node-eu',
            permission: 'node:read',
        })
        const liveUnavailable = await liveDecide({
            db: unavailableDb,
            scope: node('node-eu'),
            lineage: [node('node-eu'), platform],
            permission: 'node:read',
            facts: { now: Date.now() },
        })
        expect(explainedUnavailable.allowed).toBe(false)
        expect(liveUnavailable.allowed).toBe(false)
        expect(explainedUnavailable.violations[0]).toMatchObject({
            code: 'node_selector_unresolved',
            dependency: 'node_inventory',
        })
        expect(liveUnavailable.violations?.[0]).toMatchObject({
            code: 'node_selector_unresolved',
            dependency: 'node_inventory',
        })
    })
})
