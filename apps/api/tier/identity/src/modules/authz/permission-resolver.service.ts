import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    conditionFromStoredGrant,
    groupGrantPermissions,
    resolveGroupGrantChain,
    type GroupGrantChainNode,
    type Permission,
    type PermissionViolation,
} from '@deployer/auth/authz'
import {
    AuthzUnavailableError,
    PermissionResolver,
    resolveNodeSelector,
    type Grant,
    type GrantDecision,
    type NodeInventoryEntry,
    type PermissionSnapshot,
    type PermissionSnapshotReader,
    type ResolutionRequest,
} from '@deployer/auth/permissions'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    authzEpoch,
    authzGrantConditions,
    authzGrants,
    authzRoles,
    roles,
    user,
} from '@deployer/schema/global/identity/index'
import { projects } from '@deployer/schema/global/project/deployment'
import { groupGrants, groups } from '@deployer/schema/global/project/group'
import type { DatabaseShape } from '@deployer/shared/core/modules/database/storage'

import { GrantUnavailable } from './authz.errors'

/**
 * The process's permission resolver (`SEC-055`, `AUTHZ-019`).
 *
 * The pure `PermissionResolver` owns the epoch cache and the deny-first evaluation; this class owns the read: one
 * transaction-free pair of queries (the catalogue epoch and rows) plus the subject's platform grant, which is the
 * `user.role` projection until `authz_grants` lands. Every failure is `GrantUnavailable`, so a handler refuses with a
 * typed error instead of deciding from an empty set.
 *
 * The read is what identity is allowed to do — it is the writer of these tables. Every other service gets the same
 * answer through the snapshot endpoint/port, not through this file.
 */
export interface PermissionResolverShape {
    readonly capabilities: (
        request: ResolutionRequest
    ) => Effect.Effect<readonly Permission[], GrantUnavailable>
    readonly decide: (
        request: ResolutionRequest & { readonly permission: Permission }
    ) => Effect.Effect<GrantDecision, GrantUnavailable>
    /** The epoch the last read saw, for the decision log. */
    readonly epoch: () => Effect.Effect<number | null>
    /** Drop the cache after a write (`authz_changed`), so the next decision reads again. */
    readonly invalidate: () => Effect.Effect<void>
}

/**
 * The snapshot reader over identity's own tables (`SEC-055`, `AUTHZ-019`).
 *
 * It reads every live user grant, including conditioned grants and `node_selector`
 * grants resolved against the active `cluster_nodes` inventory, and folds the user's
 * `group_grants` (and role-subject grants matched by the subject's roles) onto the
 * project/group lineage. Any resolution it cannot complete is omitted fail-closed and
 * reported as a typed violation where useful (`node_selector_unresolved`).
 */
export function permissionSnapshotReader(
    db: DatabaseShape['db']
): PermissionSnapshotReader {
    return {
        read: async (subjectId: string): Promise<PermissionSnapshot> => {
            const [epochRow] = await db
                .select({ value: authzEpoch.value })
                .from(authzEpoch)
                .where(eq(authzEpoch.id, 'global'))
                .limit(1)

            // The role catalogue: `authz_roles` is the target table, `roles` the interim projection the rest of the
            // service still writes. The former wins when both declare a name; the latter keeps the platform working
            // until the seed writer lands (`SEC-052`).
            const legacyRows = await db
                .select({ name: roles.name, permissions: roles.permissions })
                .from(roles)
                .where(eq(roles.scope, 'platform'))
            const catalogueRows = await db
                .select({
                    id: authzRoles.id,
                    name: authzRoles.name,
                    permissions: authzRoles.permissions,
                })
                .from(authzRoles)

            const permissionsByName = new Map<string, readonly string[]>()
            for (const row of legacyRows) {
                permissionsByName.set(row.name, row.permissions)
            }
            for (const row of catalogueRows) {
                permissionsByName.set(row.name, row.permissions)
            }
            const nameById = new Map(
                catalogueRows.map((row) => [row.id, row.name])
            )

            const [account] = await db
                .select({ role: user.role })
                .from(user)
                .where(
                    and(
                        eq(user.id, subjectId),
                        or(eq(user.banned, false), isNull(user.banned))
                    )
                )
                .limit(1)

            const grantRows = await db
                .select({
                    id: authzGrants.id,
                    subjectId: authzGrants.subjectId,
                    roleId: authzGrants.roleId,
                    permissions: authzGrants.permissions,
                    effect: authzGrants.effect,
                    scopeType: authzGrants.scopeType,
                    scopeId: authzGrants.scopeId,
                    scopeSelector: authzGrants.scopeSelector,
                    revokedAt: authzGrants.revokedAt,
                    expiresAt: authzGrants.expiresAt,
                    notBefore: authzGrants.notBefore,
                    conditionJson: authzGrants.condition,
                    conditionKind: authzGrantConditions.kind,
                    conditionParams: authzGrantConditions.params,
                    conditionReason: authzGrantConditions.reason,
                })
                .from(authzGrants)
                .leftJoin(
                    authzGrantConditions,
                    eq(authzGrantConditions.grantId, authzGrants.id)
                )
                .where(
                    and(
                        eq(authzGrants.subjectType, 'user'),
                        eq(authzGrants.subjectId, subjectId),
                        isNull(authzGrants.revokedAt)
                    )
                )

            const now = Date.now()
            const grants: Grant[] = []
            const violations: PermissionViolation[] = []
            const inventory: {
                loaded: boolean
                nodes: readonly NodeInventoryEntry[] | null
                reason: string | null
            } = { loaded: false, nodes: null, reason: null }
            const loadInventory = async () => {
                if (inventory.loaded) return inventory
                inventory.loaded = true
                try {
                    const rows = await db
                        .select({
                            nodeId: clusterNodes.nodeId,
                            labels: clusterNodes.labels,
                            status: clusterNodes.status,
                            healthy: clusterNodes.healthy,
                        })
                        .from(clusterNodes)
                        .where(
                            and(
                                eq(clusterNodes.status, 'active'),
                                eq(clusterNodes.healthy, true)
                            )
                        )
                    inventory.nodes = rows
                        .filter(
                            (row) =>
                                row.status === 'active' &&
                                row.healthy &&
                                typeof row.nodeId === 'string' &&
                                row.nodeId.length > 0
                        )
                        .map((row) => ({
                            nodeId: row.nodeId,
                            labels: row.labels ?? null,
                        }))
                } catch (cause) {
                    inventory.nodes = null
                    inventory.reason =
                        cause instanceof Error ? cause.message : String(cause)
                }
                return inventory
            }

            for (const row of grantRows) {
                if (row.revokedAt !== null) continue
                if (row.notBefore !== null && row.notBefore.getTime() > now)
                    continue
                const effect = row.effect === 'deny' ? 'deny' : 'allow'
                const condition = conditionFromStoredGrant(
                    {
                        conditionJson: row.conditionJson ?? null,
                        conditionKind: row.conditionKind ?? null,
                        conditionParams: row.conditionParams ?? null,
                        conditionReason: row.conditionReason ?? null,
                    },
                    effect
                )
                const conditionField =
                    condition === undefined ? {} : { condition }
                const expiry = {
                    expiresAt: row.expiresAt?.getTime() ?? null,
                    revokedAt: null,
                }

                if (row.scopeType === 'node_selector') {
                    const current = await loadInventory()
                    if (current.nodes === null) {
                        violations.push({
                            code: 'node_selector_unresolved',
                            permission: null,
                            grantId: row.id,
                            dependency: 'node_inventory',
                            detail:
                                current.reason === null
                                    ? 'cluster_nodes node inventory is unavailable'
                                    : `cluster_nodes node inventory is unavailable: ${current.reason}`,
                        })
                        continue
                    }
                    const resolution = resolveNodeSelector(
                        row.scopeSelector,
                        current.nodes
                    )
                    if (!resolution.ok) {
                        violations.push({
                            code: 'node_selector_unresolved',
                            permission: null,
                            grantId: row.id,
                            dependency: 'node_inventory',
                            detail: `node selector could not be resolved: ${resolution.reason}`,
                        })
                        continue
                    }
                    if (resolution.nodeIds.length === 0) {
                        violations.push({
                            code: 'node_selector_unresolved',
                            permission: null,
                            grantId: row.id,
                            dependency: 'node_inventory',
                            detail: 'node selector matched no active node in cluster_nodes node inventory',
                        })
                        continue
                    }
                    for (const nodeId of resolution.nodeIds) {
                        const scope = { kind: 'node' as const, id: nodeId }
                        if (row.roleId !== null) {
                            const role = nameById.get(row.roleId)
                            if (role === undefined) continue
                            grants.push({
                                id: `${row.id}:${nodeId}`,
                                subjectId,
                                effect,
                                target: { kind: 'role', role },
                                scope,
                                ...expiry,
                                ...conditionField,
                            })
                            continue
                        }
                        for (const permission of row.permissions ?? []) {
                            grants.push({
                                id: `${row.id}:${nodeId}:${permission}`,
                                subjectId,
                                effect,
                                target: { kind: 'permission', permission },
                                scope,
                                ...expiry,
                                ...conditionField,
                            })
                        }
                    }
                    continue
                }

                const scope = {
                    kind: row.scopeType,
                    ...(row.scopeId === null ? {} : { id: row.scopeId }),
                }

                if (row.roleId !== null) {
                    const role = nameById.get(row.roleId)
                    if (role === undefined) continue
                    grants.push({
                        id: row.id,
                        subjectId,
                        effect,
                        target: { kind: 'role', role },
                        scope,
                        ...expiry,
                        ...conditionField,
                    })
                    continue
                }

                for (const permission of row.permissions ?? []) {
                    grants.push({
                        id: `${row.id}:${permission}`,
                        subjectId,
                        effect,
                        target: { kind: 'permission', permission },
                        scope,
                        ...expiry,
                        ...conditionField,
                    })
                }
            }

            // Migration fallback: no grant rows yet, so the `user.role` projection is the grant. Once `SEC-052` writes
            // `authz_grants`, a subject WITH rows uses those and the projection is never consulted — which is what makes
            // a revoke stick.
            if (grantRows.length === 0) {
                const role = account?.role
                if (role !== undefined) {
                    grants.push({
                        id: `platform-role:${subjectId}`,
                        subjectId,
                        effect: 'allow',
                        target: { kind: 'role', role },
                        scope: { kind: 'platform' },
                    })
                }
            }

            // Fold group grants: direct user grants plus role-subject grants matching
            // any role the subject holds. Every chain, project and tenant check is
            // resolved from the stored tree; anything unresolvable is omitted.
            const roleNames = new Set<string>()
            if (account?.role !== undefined) roleNames.add(account.role)
            for (const row of grantRows) {
                if (row.roleId === null) continue
                const name = nameById.get(row.roleId)
                if (name !== undefined) roleNames.add(name)
            }
            try {
                const subjectCondition =
                    roleNames.size === 0
                        ? and(
                              eq(groupGrants.subjectType, 'user'),
                              eq(groupGrants.subjectId, subjectId)
                          )
                        : or(
                              and(
                                  eq(groupGrants.subjectType, 'user'),
                                  eq(groupGrants.subjectId, subjectId)
                              ),
                              and(
                                  eq(groupGrants.subjectType, 'role'),
                                  inArray(groupGrants.subjectId, [...roleNames])
                              )
                          )
                const rawGroupGrants = await db
                    .select({
                        grantId: groupGrants.id,
                        groupId: groupGrants.groupId,
                        role: groupGrants.role,
                        subjectType: groupGrants.subjectType,
                        subjectId: groupGrants.subjectId,
                    })
                    .from(groupGrants)
                    .innerJoin(groups, eq(groups.id, groupGrants.groupId))
                    .where(subjectCondition)
                const relevantGroupGrants = rawGroupGrants.filter(
                    (row) =>
                        (row.subjectType === 'user' &&
                            row.subjectId === subjectId) ||
                        (row.subjectType === 'role' &&
                            roleNames.has(row.subjectId))
                )
                if (relevantGroupGrants.length > 0) {
                    const groupCache = new Map<string, GroupGrantChainNode>()
                    const attemptedGroups = new Set<string>()
                    let pending = [
                        ...new Set(
                            relevantGroupGrants.map((grant) => grant.groupId)
                        ),
                    ]
                    for (
                        let round = 0;
                        round < 64 && pending.length > 0;
                        round += 1
                    ) {
                        const next = new Set<string>()
                        for (const groupId of pending) {
                            if (
                                groupCache.has(groupId) ||
                                attemptedGroups.has(groupId)
                            )
                                continue
                            attemptedGroups.add(groupId)
                            const rows = await db
                                .select({
                                    id: groups.id,
                                    parentId: groups.parentId,
                                    projectId: groups.projectId,
                                    organizationId: groups.organizationId,
                                })
                                .from(groups)
                                .where(inArray(groups.id, [groupId]))
                            const row = rows.find(
                                (candidate) => candidate.id === groupId
                            )
                            if (row === undefined) continue
                            groupCache.set(groupId, {
                                id: row.id,
                                parentId: row.parentId,
                                projectId: row.projectId,
                                organizationId: row.organizationId,
                            })
                            if (
                                row.projectId === null &&
                                row.parentId !== null &&
                                !attemptedGroups.has(row.parentId)
                            )
                                next.add(row.parentId)
                        }
                        pending = [...next]
                    }
                    const projectCache = new Map<
                        string,
                        { readonly organizationId: string | null }
                    >()
                    const projectIds = [
                        ...new Set(
                            [...groupCache.values()].flatMap((node) =>
                                node.projectId === null ? [] : [node.projectId]
                            )
                        ),
                    ]
                    if (projectIds.length > 0) {
                        const rows = await db
                            .select({
                                id: projects.id,
                                organizationId: projects.organizationId,
                            })
                            .from(projects)
                            .where(inArray(projects.id, projectIds))
                        for (const row of rows) {
                            if (!projectIds.includes(row.id)) continue
                            projectCache.set(row.id, {
                                organizationId: row.organizationId,
                            })
                        }
                    }
                    for (const grant of relevantGroupGrants) {
                        const permissions = groupGrantPermissions(grant.role)
                        if (permissions === null) continue
                        const resolution = resolveGroupGrantChain({
                            groupId: grant.groupId,
                            lookupGroup: (id) => groupCache.get(id),
                            lookupProject: (id) =>
                                projectCache.has(id)
                                    ? projectCache.get(id)
                                    : null,
                        })
                        if (!resolution.ok) continue
                        const scopes: {
                            readonly kind: 'group' | 'project'
                            readonly id: string
                        }[] = [{ kind: 'group', id: grant.groupId }]
                        if (grant.groupId === resolution.rootGroupId) {
                            scopes.push({
                                kind: 'project',
                                id: resolution.projectId,
                            })
                        }
                        for (const scope of scopes) {
                            for (const permission of permissions) {
                                grants.push({
                                    id: `group:${grant.grantId}:${scope.kind}:${scope.id}:${permission}`,
                                    subjectId,
                                    effect: 'allow',
                                    target: {
                                        kind: 'permission',
                                        permission,
                                    },
                                    scope,
                                })
                            }
                        }
                    }
                }
            } catch {
                // A group-grant read/resolution failure refuses group-derived
                // access rather than letting the snapshot fail open.
            }

            return {
                epoch: epochRow?.value ?? 1,
                roles: [...permissionsByName.entries()].map(
                    ([name, permissions]) => ({
                        name,
                        permissions: [...permissions],
                    })
                ),
                grants,
                ...(violations.length === 0 ? {} : { violations }),
            }
        },
    }
}

const toUnavailable = (cause: unknown): GrantUnavailable =>
    cause instanceof AuthzUnavailableError
        ? new GrantUnavailable({ reason: cause.reason, cause })
        : new GrantUnavailable({
              reason: 'the permission snapshot could not be read',
              cause,
          })

export class PermissionResolverService extends Context.Service<
    PermissionResolverService,
    PermissionResolverShape
>()('identity/PermissionResolverService') {
    static readonly live = class PermissionResolverServiceImpl implements PermissionResolverShape {
        private readonly resolver: PermissionResolver

        constructor(reader: PermissionSnapshotReader) {
            this.resolver = new PermissionResolver(reader)
        }

        capabilities(
            request: ResolutionRequest
        ): ReturnType<PermissionResolverShape['capabilities']> {
            return Effect.tryPromise({
                try: () => this.resolver.capabilities(request),
                catch: toUnavailable,
            })
        }

        decide(
            request: ResolutionRequest & { readonly permission: Permission }
        ): ReturnType<PermissionResolverShape['decide']> {
            return Effect.tryPromise({
                try: () => this.resolver.decide(request),
                catch: toUnavailable,
            })
        }

        epoch(): ReturnType<PermissionResolverShape['epoch']> {
            return Effect.sync(() => this.resolver.epoch)
        }

        invalidate(): ReturnType<PermissionResolverShape['invalidate']> {
            return Effect.sync(() => {
                this.resolver.invalidate()
            })
        }
    }
}
