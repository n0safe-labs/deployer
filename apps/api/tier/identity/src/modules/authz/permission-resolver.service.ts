import { and, eq, isNull, or } from 'drizzle-orm'
import { Cause, Context, Effect } from 'effect'

import type { Facts, Permission } from '@deployer/auth/authz'
import { conditionFailure } from '@deployer/auth/authz'
import {
    evaluate,
    expandGrant,
    liveGrantsFor,
    type Grant,
    type GrantDecision,
    type PermissionCatalogue,
    type PermissionSnapshot,
    type ResolutionRequest,
} from '@deployer/auth/permissions'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
    user,
} from '@deployer/schema/global/identity/index'

import {
    storage,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { GrantUnavailable } from './authz.errors'

/**
 * The process's permission resolver (`SEC-055`, `AUTHZ-019`).
 *
 * This Effect-native resolver owns the epoch cache and the deny-first evaluation through the shared pure primitives,
 * because the shared `PermissionResolver` only accepts a Promise snapshot reader. The read is one transaction-free
 * pair of queries (the catalogue epoch and rows) plus the subject's platform grant, which is the `user.role`
 * projection until `authz_grants` lands. Every failure is `GrantUnavailable`, so a handler refuses with a typed error
 * instead of deciding from an empty set.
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

/** The Effect-native snapshot reader: identity's tables answer inside the caller's Effect. */
export type PermissionSnapshotEffectReader = {
    readonly read: (
        subjectId: string
    ) => Effect.Effect<PermissionSnapshot, unknown>
}

const DEFAULT_TTL_MS = 30_000

interface CacheEntry {
    readonly snapshot: PermissionSnapshot
    readonly readAt: number
}

/** The catalogue as the decision reads it: role name → permissions. */
const rolesOf = (
    catalogueRoles: PermissionCatalogue['roles']
): Readonly<Record<string, readonly string[]>> =>
    Object.fromEntries(
        catalogueRoles.map((role) => [role.name, role.permissions])
    )

const scopeKey = (scope: ResolutionRequest['scope']): string =>
    `${scope.kind}${scope.id === undefined ? '' : `:${scope.id}`}`

const requestKey = (request: ResolutionRequest): string =>
    [
        request.subjectId,
        scopeKey(request.scope),
        request.facts?.environmentKind ?? '',
        request.facts?.ownerId ?? '',
    ].join('\u0000')

const toUnavailable = (cause: unknown): GrantUnavailable =>
    new GrantUnavailable({
        reason: 'the authorization snapshot could not be read',
        cause,
    })

/** The snapshot reader over identity's own tables. One platform `allow` grant per account, from `user.role`. */
export function permissionSnapshotReader(
    database: DatabaseShape
): PermissionSnapshotEffectReader {
    return {
        read: (subjectId) =>
            storage(database, (db) =>
                Effect.gen(function* () {
                    const [epochRow] = yield* db
                        .select({ value: authzEpoch.value })
                        .from(authzEpoch)
                        .where(eq(authzEpoch.id, 'global'))
                        .limit(1)

                    // The role catalogue: `authz_roles` is the target table, `roles` the interim projection the rest of the
                    // service still writes. The former wins when both declare a name; the latter keeps the platform working
                    // until the seed writer lands (`SEC-052`).
                    const legacyRows = yield* db
                        .select({
                            name: roles.name,
                            permissions: roles.permissions,
                        })
                        .from(roles)
                        .where(eq(roles.scope, 'platform'))
                    const catalogueRows = yield* db
                        .select({
                            id: authzRoles.id,
                            name: authzRoles.name,
                            permissions: authzRoles.permissions,
                        })
                        .from(authzRoles)

                    const permissionsByName = new Map<
                        string,
                        readonly string[]
                    >()
                    for (const row of legacyRows) {
                        permissionsByName.set(row.name, row.permissions)
                    }
                    for (const row of catalogueRows) {
                        permissionsByName.set(row.name, row.permissions)
                    }
                    const nameById = new Map(
                        catalogueRows.map((row) => [row.id, row.name])
                    )

                    const [account] = yield* db
                        .select({ role: user.role })
                        .from(user)
                        .where(
                            and(
                                eq(user.id, subjectId),
                                or(
                                    eq(user.banned, false),
                                    isNull(user.banned)
                                )
                            )
                        )
                        .limit(1)

                    const grantRows = yield* db
                        .select()
                        .from(authzGrants)
                        .where(
                            and(
                                eq(authzGrants.subjectType, 'user'),
                                eq(authzGrants.subjectId, subjectId),
                                isNull(authzGrants.revokedAt)
                            )
                        )

                    const now = Date.now()
                    const grants: Grant[] = []
                    for (const row of grantRows) {
                        // A condition is a DFilter evaluated by its plugin; this reader cannot evaluate one, and applying the
                        // grant unconditionally would be a fail-open. Skip it until the plugin is wired (`SEC-069`).
                        if (
                            row.condition !== null &&
                            row.condition !== undefined
                        ) {
                            continue
                        }
                        // A node selector is not a scope id: it needs the node plugin to match labels (`SEC-056`).
                        if (row.scopeType === 'node_selector') continue
                        if (
                            row.notBefore !== null &&
                            row.notBefore.getTime() > now
                        ) {
                            continue
                        }

                        const scope = {
                            kind: row.scopeType,
                            id: row.scopeId ?? undefined,
                        }
                        const expiry = {
                            expiresAt: row.expiresAt?.getTime() ?? null,
                            revokedAt: row.revokedAt?.getTime() ?? null,
                        }

                        if (row.roleId !== null) {
                            const role = nameById.get(row.roleId)
                            if (role === undefined) continue
                            grants.push({
                                id: row.id,
                                subjectId,
                                effect: row.effect,
                                target: { kind: 'role', role },
                                scope,
                                ...expiry,
                            })
                            continue
                        }

                        for (const permission of row.permissions ?? []) {
                            grants.push({
                                id: `${row.id}:${permission}`,
                                subjectId,
                                effect: row.effect,
                                target: { kind: 'permission', permission },
                                scope,
                                ...expiry,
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

                    return {
                        epoch: epochRow?.value ?? 1,
                        roles: [...permissionsByName.entries()].map(
                            ([name, permissions]) => ({
                                name,
                                permissions: [...permissions],
                            })
                        ),
                        grants,
                    }
                })
            ),
    }
}

export class PermissionResolverService extends Context.Service<
    PermissionResolverService,
    PermissionResolverShape
>()('identity/PermissionResolverService') {
    static readonly live = class PermissionResolverServiceImpl implements PermissionResolverShape {
        private readonly cache = new Map<string, CacheEntry>()

        constructor(private readonly reader: PermissionSnapshotEffectReader) {}

        /**
         * Read one subject's snapshot, failing closed. Matches the shared `PermissionResolver` cache contract while
         * staying in Effect; the shared package still exposes only the Promise reader.
         */
        private readSnapshot(
            subjectId: string
        ): Effect.Effect<PermissionSnapshot, GrantUnavailable> {
            return Effect.suspend(() => this.reader.read(subjectId)).pipe(
                Effect.catchCause((cause) =>
                    Effect.fail(toUnavailable(Cause.squash(cause)))
                )
            )
        }

        private snapshotFor(
            request: ResolutionRequest
        ): Effect.Effect<PermissionSnapshot, GrantUnavailable> {
            return Effect.gen({ self: this }, function* () {
                const cached = this.cache.get(request.subjectId)
                const at = Date.now()
                if (
                    request.fresh !== true &&
                    cached !== undefined &&
                    at - cached.readAt <= DEFAULT_TTL_MS
                ) {
                    return cached.snapshot
                }

                const snapshot = yield* this.readSnapshot(request.subjectId)
                this.cache.set(request.subjectId, { snapshot, readAt: at })
                return snapshot
            })
        }

        private resolve(request: ResolutionRequest): Effect.Effect<
            {
                readonly snapshot: PermissionSnapshot
                readonly roles: Readonly<Record<string, readonly string[]>>
                readonly facts: Facts
            },
            GrantUnavailable
        > {
            return Effect.gen({ self: this }, function* () {
                const snapshot = yield* this.snapshotFor(request)
                return {
                    snapshot,
                    roles: rolesOf(snapshot.roles),
                    facts: {
                        actorId: request.subjectId,
                        ownerId: request.facts?.ownerId ?? null,
                        environmentKind:
                            request.facts?.environmentKind ?? null,
                        now: request.facts?.now ?? Date.now(),
                    },
                }
            })
        }

        capabilities(
            request: ResolutionRequest
        ): ReturnType<PermissionResolverShape['capabilities']> {
            return Effect.gen({ self: this }, function* () {
                const key = requestKey(request)
                const memo = request.memo?.get(key)
                if (memo !== undefined) return memo

                const { snapshot, roles, facts } = yield* this.resolve(
                    request
                )
                const allowed = new Set<string>()
                const denied = new Set<string>()

                for (const grant of liveGrantsFor(
                    snapshot.grants,
                    request.subjectId,
                    request.lineage,
                    facts.now
                )) {
                    if (conditionFailure(grant.condition, facts) !== null)
                        continue
                    const target = grant.effect === 'deny' ? denied : allowed
                    for (const permission of expandGrant(grant, roles)) {
                        target.add(permission)
                    }
                }

                const ceiling = request.ceiling
                const resolved = [...allowed].filter(
                    (permission) =>
                        !denied.has(permission) &&
                        (ceiling === undefined ||
                            ceiling.includes(permission))
                ) as readonly Permission[]

                request.memo?.set(key, resolved)
                return resolved
            })
        }

        decide(
            request: ResolutionRequest & { readonly permission: Permission }
        ): ReturnType<PermissionResolverShape['decide']> {
            return Effect.gen({ self: this }, function* () {
                const { snapshot, roles, facts } = yield* this.resolve(
                    request
                )
                return evaluate({
                    actorId: request.subjectId,
                    permission: request.permission,
                    scope: request.scope,
                    lineage: request.lineage,
                    grants: snapshot.grants,
                    roles,
                    facts,
                    ceiling: request.ceiling,
                })
            })
        }

        epoch(): ReturnType<PermissionResolverShape['epoch']> {
            return Effect.sync(() => {
                let newest: number | null = null
                for (const entry of this.cache.values()) {
                    if (
                        newest === null ||
                        entry.snapshot.epoch > newest
                    ) {
                        newest = entry.snapshot.epoch
                    }
                }
                return newest
            })
        }

        invalidate(): ReturnType<PermissionResolverShape['invalidate']> {
            return Effect.sync(() => {
                this.cache.clear()
            })
        }
    }
}
