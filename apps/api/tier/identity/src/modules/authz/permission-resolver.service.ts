import { and, eq, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { Permission } from '@deployer/auth/authz'
import {
    AuthzUnavailableError,
    PermissionResolver,
    type Grant,
    type GrantDecision,
    type PermissionSnapshot,
    type PermissionSnapshotReader,
    type ResolutionRequest,
} from '@deployer/auth/permissions'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
    user,
} from '@deployer/schema/global/identity/index'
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

/** The snapshot reader over identity's own tables. One platform `allow` grant per account, from `user.role`. */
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
                // grant unconditionally would be a fail-open. Skip it until the plugin is wired (`SEC-069`). This
                // also keeps every typed condition (owner/environment/time/ip/cidr/ip-range/weekday) fail-closed here.
                if (row.condition !== null && row.condition !== undefined) {
                    continue
                }
                // A node selector is not a scope id: it needs the node plugin to match labels (`SEC-056`).
                if (row.scopeType === 'node_selector') continue
                if (row.notBefore !== null && row.notBefore.getTime() > now) {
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
