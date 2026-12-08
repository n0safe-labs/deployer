import {
    and,
    count,
    desc,
    eq,
    gt,
    inArray,
    isNull,
    lte,
    ne,
    notExists,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    roleContentHash,
    type ScopeKind,
} from '@deployer/auth/authz'
import type {
    CatalogueAssignment,
    CatalogueRole,
} from '@deployer/auth/permissions'
import {
    authzEpoch,
    authzGrants,
    authzRoles,
    roles,
    user,
} from '@deployer/nest-schema/global/identity/index'
import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

/** One role, as the tables store it. `source` says which table answered. */
export type RoleRow = {
    readonly id: string
    readonly name: string
    /** The stored scope kind. `platform` is the product's `global`. */
    readonly scope: ScopeKind
    /** The one resource a custom role is bound to; null means assignable anywhere at its scope. */
    readonly resourceId: string | null
    readonly rank: number
    readonly label: string
    readonly description: string | null
    readonly color: string | null
    readonly isSystem: boolean
    readonly permissions: string[]
    /** Live custom assignments, plus the accounts holding a built-in role. */
    readonly assignedCount: number
    /** `legacy` is a custom row in the old `roles` table: editable, but not scope-aware. */
    readonly source: 'builtin' | 'legacy' | 'custom'
}

/** A role without its generated id: what the seed and a custom-role editor write. */
export type RoleSeedRow = Omit<
    RoleRow,
    'id' | 'resourceId' | 'assignedCount' | 'source'
> & { readonly resourceId?: string | null }

/** Fields an update may change. The name is the stable key and never changes. */
export type RolePatch = {
    readonly rank?: number
    readonly label?: string
    readonly description?: string | null
    readonly color?: string | null
    readonly permissions?: readonly string[]
    readonly scope?: ScopeKind
    readonly resourceId?: string | null
}

/** A live custom-role assignment. */
export type RoleAssignmentRow = {
    readonly id: string
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly roleName: string
    readonly roleLabel: string
    readonly roleScope: ScopeKind
    readonly resourceId: string | null
    readonly rolePermissions: string[]
    readonly scope: ScopeKind
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly createdAt: Date
}

export type AssignmentFilter = {
    readonly subjectId?: string
    readonly roleId?: string
    /** `global` is the product name for the stored `platform` scope. */
    readonly scope?: ScopeKind | 'global'
    readonly scopeId?: string
}

export type AssignmentInput = {
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly scope: ScopeKind
    readonly scopeId: string | null
    readonly grantedBy: string
}

export type RoleRepositoryShape = {
    readonly list: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleRow[], never, DatabasePort>
    /** Whether `name` is a platform role this deployment knows (built-in or custom). */
    readonly isKnownPlatformRole: (
        name: string
    ) => Effect.Effect<boolean, never, DatabasePort>
    /** Upsert on `(scope, name)`: re-seeding refreshes the built-in roles and never duplicates one. */
    readonly seed: (
        rows: readonly RoleSeedRow[]
    ) => Effect.Effect<void, never, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    /** The platform role a `user.role` string names, built-in or custom, with its permissions. */
    readonly findPlatformByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly findByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly create: (
        row: RoleSeedRow
    ) => Effect.Effect<RoleRow, never, DatabasePort>
    readonly update: (
        id: string,
        patch: RolePatch
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    /**
     * `deleted` when the row went, `held` when an account or a live assignment still uses it,
     * `missing` when there was no such role.
     */
    readonly delete: (
        id: string
    ) => Effect.Effect<'deleted' | 'held' | 'missing', never, DatabasePort>
    readonly countLiveAssignments: (
        roleId: string
    ) => Effect.Effect<number, never, DatabasePort>
    readonly countUsersWithRole: (
        name: string
    ) => Effect.Effect<number, never, DatabasePort>
    /** Every live assignment, optionally narrowed. */
    readonly listAssignments: (
        filter?: AssignmentFilter
    ) => Effect.Effect<RoleAssignmentRow[], never, DatabasePort>
    readonly findAssignmentById: (
        id: string
    ) => Effect.Effect<RoleAssignmentRow | null, never, DatabasePort>
    /** Idempotent replace: the subject's existing live grant of the same role is revoked. */
    readonly assign: (
        input: AssignmentInput
    ) => Effect.Effect<RoleAssignmentRow | null, never, DatabasePort>
    readonly unassign: (
        id: string
    ) => Effect.Effect<'revoked' | 'missing', never, DatabasePort>
    /** The account's stored platform role, or null when it does not exist. */
    readonly userRole: (
        userId: string
    ) => Effect.Effect<string | null, never, DatabasePort>
    /** Every platform role with its permissions, for the authorization snapshot (`SEC-055`). */
    readonly loadCatalogue: () => Effect.Effect<
        {
            epoch: number
            roles: CatalogueRole[]
            assignments: CatalogueAssignment[]
        },
        never,
        DatabasePort
    >
}

/**
 * The upsert itself, over a database handle: the seeder and the repository share it, so there is one statement.
 *
 * A re-seed changes what built-in roles GRANT, so the epoch moves in the same transaction: otherwise every
 * running process keeps the permissions it loaded at boot and a deployment that adds a permission to a role
 * takes effect only after a restart (the cache would outlive the edit that invalidated it).
 */
export async function upsertRoles(
    db: DatabaseShape['db'],
    rows: readonly RoleSeedRow[]
): Promise<void> {
    if (rows.length === 0) return
    await db.transaction(async (tx) => {
        await tx
            .insert(roles)
            .values(
                rows.map(({ resourceId: _resourceId, ...row }) => ({
                    ...row,
                    permissions: [...row.permissions],
                }))
            )
            .onConflictDoUpdate({
                target: [roles.scope, roles.name],
                // `excluded` is the row that WOULD have been inserted. Referencing `roles.rank` here would set the column to
                // itself and silently freeze every built-in role at its first-seeded permissions.
                set: {
                    rank: sql`excluded.rank`,
                    label: sql`excluded.label`,
                    description: sql`excluded.description`,
                    color: sql`excluded.color`,
                    isSystem: sql`excluded.is_system`,
                    permissions: sql`excluded.permissions`,
                    updatedAt: new Date(),
                },
            })
        await bumpAuthzEpoch(tx)
    })
}

/**
 * Bump the authorization epoch, in whatever transaction the caller is in.
 *
 * A role write and the epoch bump must COMMIT TOGETHER. Written separately, an update that
 * commits and a bump that does not leaves every process's permission snapshot pinned at the old
 * epoch: the change is stored but no reader ever reloads, and the cache outlives the edit it was
 * built for. The bump is monotonic in SQL (`value + 1`), so two concurrent bumps both land.
 */
export async function bumpAuthzEpoch(
    db: Pick<DatabaseShape['db'], 'insert'>
): Promise<void> {
    await db
        .insert(authzEpoch)
        .values({ id: 'global', value: 1 })
        .onConflictDoUpdate({
            target: authzEpoch.id,
            set: { value: sql`${authzEpoch.value} + 1`, updatedAt: new Date() },
        })
}

/** The `roles` row as the domain reads it. */
function toBuiltInRow(
    row: typeof roles.$inferSelect,
    assignedCount = 0
): RoleRow {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope as ScopeKind,
        resourceId: null,
        rank: row.rank,
        label: row.label,
        description: row.description,
        color: row.color,
        isSystem: row.isSystem,
        permissions: [...row.permissions],
        assignedCount,
        source: row.isSystem ? 'builtin' : 'legacy',
    }
}

/** The `authz_roles` row as the domain reads it. */
function toCustomRow(
    row: typeof authzRoles.$inferSelect,
    assignedCount = 0
): RoleRow {
    return {
        id: row.id,
        name: row.name,
        scope: row.scopeKind,
        resourceId: row.resourceId,
        rank: row.rank,
        label: row.label ?? row.name,
        description: row.description,
        color: row.color,
        isSystem: row.kind === 'system',
        permissions: [...row.permissions],
        assignedCount,
        source: 'custom',
    }
}

function assignmentRow(
    row: {
        id: string
        subjectType: string
        subjectId: string
        roleId: string
        scopeType: string
        scopeId: string | null
        effect: string
        createdAt: Date
    },
    role: {
        name: string
        label: string | null
        scopeKind: string
        resourceId: string | null
        permissions: readonly string[]
    }
): RoleAssignmentRow {
    return {
        id: row.id,
        subjectType:
            row.subjectType === 'organization' ? 'organization' : 'user',
        subjectId: row.subjectId,
        roleId: row.roleId,
        roleName: role.name,
        roleLabel: role.label ?? role.name,
        roleScope: role.scopeKind as ScopeKind,
        resourceId: role.resourceId,
        rolePermissions: [...role.permissions],
        scope: row.scopeType as ScopeKind,
        scopeId: row.scopeId,
        effect: row.effect === 'deny' ? 'deny' : 'allow',
        createdAt: row.createdAt,
    }
}

/**
 * Active (non-banned) humans holding `role`, for the boot invariant (`SEC-081`).
 *
 * `user.role` is the projection the authz snapshot reads; a banned owner does not count because they cannot sign in to
 * recover anything. Kept beside `upsertRoles` so the seed and the check read the same table without a service hop.
 */
export async function countActiveUsersWithRole(
    db: DatabaseShape['db'],
    role: string
): Promise<number> {
    const [row] = await db
        .select({ value: count() })
        .from(user)
        .where(
            and(
                eq(user.role, role),
                or(eq(user.banned, false), isNull(user.banned))
            )
        )
    return row?.value ?? 0
}

/**
 * The role catalogue: reads for the picker, and the idempotent seed that keeps the built-ins in sync.
 *
 * The database is yielded inside the method that queries with it, so this is a class the module provides
 * with `useClass` — no `serviceOver` closure and no factory holding the queries.
 */
export class RoleRepository extends Context.Service<
    RoleRepository,
    RoleRepositoryShape
>()('identity/RoleRepository') {
    static readonly live = class RoleRepositoryImpl implements RoleRepositoryShape {
        isKnownPlatformRole(
            name: string
        ): ReturnType<RoleRepositoryShape['isKnownPlatformRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select({ id: roles.id })
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    if (builtIn !== undefined) return true
                    const [custom] = await database.db
                        .select({ id: authzRoles.id })
                        .from(authzRoles)
                        .where(
                            and(
                                eq(authzRoles.scopeKind, 'platform'),
                                eq(authzRoles.name, name)
                            )
                        )
                        .limit(1)
                    return custom !== undefined
                })
            })
        }

        list(scope?: ScopeKind): ReturnType<RoleRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [
                        builtInRows,
                        customRows,
                        assignmentCounts,
                        userCounts,
                    ] = await Promise.all([
                        database.db.select().from(roles),
                        database.db.select().from(authzRoles),
                        database.db
                            .select({
                                roleId: authzGrants.roleId,
                                value: count(),
                            })
                            .from(authzGrants)
                            .where(isNull(authzGrants.revokedAt))
                            .groupBy(authzGrants.roleId),
                        database.db
                            .select({
                                role: user.role,
                                value: count(),
                            })
                            .from(user)
                            .groupBy(user.role),
                    ])

                    const byAssignment = new Map(
                        assignmentCounts.flatMap((row) =>
                            row.roleId === null
                                ? []
                                : [[row.roleId, row.value] as const]
                        )
                    )
                    const byUser = new Map(
                        userCounts.map((row) => [row.role, row.value] as const)
                    )

                    const builtIn = builtInRows.map((row) =>
                        toBuiltInRow(row, byUser.get(row.name) ?? 0)
                    )
                    const names = new Set(builtIn.map((row) => row.name))
                    const custom = customRows.flatMap((row) => {
                        // A custom row can never shadow a code-owned role.
                        if (
                            row.name in SYSTEM_ROLES_TABLE ||
                            names.has(row.name)
                        )
                            return []
                        return [
                            toCustomRow(
                                row,
                                (byAssignment.get(row.id) ?? 0) +
                                    (byUser.get(row.name) ?? 0)
                            ),
                        ]
                    })

                    return [...builtIn, ...custom]
                        .filter(
                            (row) => scope === undefined || row.scope === scope
                        )
                        .sort(
                            (left, right) =>
                                left.scope.localeCompare(right.scope) ||
                                right.rank - left.rank ||
                                left.name.localeCompare(right.name)
                        )
                })
            })
        }

        seed(
            rows: readonly RoleSeedRow[]
        ): ReturnType<RoleRepositoryShape['seed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    upsertRoles(database.db, rows)
                )
            })
        }

        findById(id: string): ReturnType<RoleRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(eq(roles.id, id))
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(eq(authzRoles.id, id))
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        findPlatformByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findPlatformByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(
                            and(
                                eq(authzRoles.scopeKind, 'platform'),
                                eq(authzRoles.name, name)
                            )
                        )
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        findByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(eq(roles.name, name))
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(eq(authzRoles.name, name))
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        create(row: RoleSeedRow): ReturnType<RoleRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [created] = await tx
                            .insert(authzRoles)
                            .values({
                                name: row.name,
                                kind: 'custom',
                                scopeKind: row.scope,
                                permissions: [...row.permissions],
                                contentHash: roleContentHash({
                                    name: row.name,
                                    scopeKind: row.scope,
                                    permissions: row.permissions,
                                }),
                                resourceId: row.resourceId ?? null,
                                rank: row.rank,
                                label: row.label,
                                description: row.description,
                                color: row.color,
                            })
                            .returning()
                        if (created === undefined)
                            throw new Error('role insert returned no row')
                        // The row and its epoch bump are one commit (see `bumpAuthzEpoch`).
                        await bumpAuthzEpoch(tx)
                        return toCustomRow(created)
                    })
                )
            })
        }

        update(
            id: string,
            patch: RolePatch
        ): ReturnType<RoleRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [custom] = await tx
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        if (custom !== undefined) {
                            const next = {
                                name: custom.name,
                                scopeKind: patch.scope ?? custom.scopeKind,
                                permissions:
                                    patch.permissions === undefined
                                        ? [...custom.permissions]
                                        : [...patch.permissions],
                            }
                            const [updated] = await tx
                                .update(authzRoles)
                                .set({
                                    ...(patch.scope === undefined
                                        ? {}
                                        : { scopeKind: patch.scope }),
                                    ...(patch.rank === undefined
                                        ? {}
                                        : { rank: patch.rank }),
                                    ...(patch.resourceId === undefined
                                        ? {}
                                        : { resourceId: patch.resourceId }),
                                    ...(patch.label === undefined
                                        ? {}
                                        : { label: patch.label }),
                                    ...(patch.description === undefined
                                        ? {}
                                        : { description: patch.description }),
                                    ...(patch.color === undefined
                                        ? {}
                                        : { color: patch.color }),
                                    ...(patch.permissions === undefined
                                        ? {}
                                        : {
                                              permissions: [
                                                  ...patch.permissions,
                                              ],
                                          }),
                                    contentHash: roleContentHash(next),
                                    updatedAt: new Date(),
                                })
                                .where(eq(authzRoles.id, id))
                                .returning()
                            if (updated === undefined) return null
                            await bumpAuthzEpoch(tx)
                            return toCustomRow(updated)
                        }

                        const [builtIn] = await tx
                            .select()
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        if (builtIn === undefined) return null
                        const [updated] = await tx
                            .update(roles)
                            .set({
                                ...(patch.rank === undefined
                                    ? {}
                                    : { rank: patch.rank }),
                                ...(patch.label === undefined
                                    ? {}
                                    : { label: patch.label }),
                                ...(patch.description === undefined
                                    ? {}
                                    : { description: patch.description }),
                                ...(patch.color === undefined
                                    ? {}
                                    : { color: patch.color }),
                                ...(patch.permissions === undefined
                                    ? {}
                                    : {
                                          permissions: [...patch.permissions],
                                      }),
                                updatedAt: new Date(),
                            })
                            .where(eq(roles.id, id))
                            .returning()
                        if (updated === undefined) return null
                        await bumpAuthzEpoch(tx)
                        return toBuiltInRow(updated)
                    })
                )
            })
        }

        /**
         * Delete a custom role, refusing while an account still holds it OR a live assignment
         * names it — as ONE statement.
         *
         * The service's count is a friendly read; this is the guard. `NOT EXISTS (… user.role =
         * roles.name)` and `NOT EXISTS (… authz_grants.role_id = authz_roles.id)` are evaluated
         * inside the DELETE, so a grant committed between a read and the delete cannot leave a
         * role that no longer exists.
         */
        delete(id: string): ReturnType<RoleRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const deletedCustom = await tx
                            .delete(authzRoles)
                            .where(
                                and(
                                    eq(authzRoles.id, id),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(authzGrants)
                                            .where(
                                                and(
                                                    eq(
                                                        authzGrants.roleId,
                                                        authzRoles.id
                                                    ),
                                                    isNull(
                                                        authzGrants.revokedAt
                                                    )
                                                )
                                            )
                                    ),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(user)
                                            .where(
                                                eq(user.role, authzRoles.name)
                                            )
                                    )
                                )
                            )
                            .returning({ id: authzRoles.id })
                        if (deletedCustom.length > 0) {
                            await bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [custom] = await tx
                            .select({ id: authzRoles.id })
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        if (custom !== undefined) return 'held' as const

                        const deletedBuiltIn = await tx
                            .delete(roles)
                            .where(
                                and(
                                    eq(roles.id, id),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(user)
                                            .where(eq(user.role, roles.name))
                                    )
                                )
                            )
                            .returning({ id: roles.id })
                        if (deletedBuiltIn.length > 0) {
                            await bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [builtIn] = await tx
                            .select({ id: roles.id })
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        return builtIn === undefined
                            ? ('missing' as const)
                            : ('held' as const)
                    })
                )
            })
        }

        countLiveAssignments(
            roleId: string
        ): ReturnType<RoleRepositoryShape['countLiveAssignments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ value: count() })
                        .from(authzGrants)
                        .where(
                            and(
                                eq(authzGrants.roleId, roleId),
                                isNull(authzGrants.revokedAt)
                            )
                        )
                    return row?.value ?? 0
                })
            })
        }

        countUsersWithRole(
            name: string
        ): ReturnType<RoleRepositoryShape['countUsersWithRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ value: count() })
                        .from(user)
                        .where(eq(user.role, name))
                    return row?.value ?? 0
                })
            })
        }

        listAssignments(
            filter: AssignmentFilter = {}
        ): ReturnType<RoleRepositoryShape['listAssignments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const conditions = [
                        isNull(authzGrants.revokedAt),
                        ne(authzGrants.scopeType, 'node_selector'),
                        inArray(authzGrants.subjectType, [
                            'user',
                            'organization',
                        ]),
                    ]
                    if (filter.subjectId !== undefined)
                        conditions.push(
                            eq(authzGrants.subjectId, filter.subjectId)
                        )
                    if (filter.roleId !== undefined)
                        conditions.push(eq(authzGrants.roleId, filter.roleId))
                    if (filter.scope !== undefined)
                        conditions.push(
                            eq(
                                authzGrants.scopeType,
                                filter.scope === 'global'
                                    ? 'platform'
                                    : filter.scope
                            )
                        )
                    if (filter.scopeId !== undefined)
                        conditions.push(eq(authzGrants.scopeId, filter.scopeId))

                    const rows = await database.db
                        .select({
                            id: authzGrants.id,
                            subjectType: authzGrants.subjectType,
                            subjectId: authzGrants.subjectId,
                            roleId: authzGrants.roleId,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            effect: authzGrants.effect,
                            createdAt: authzGrants.createdAt,
                            roleName: authzRoles.name,
                            roleLabel: authzRoles.label,
                            roleScope: authzRoles.scopeKind,
                            resourceId: authzRoles.resourceId,
                            rolePermissions: authzRoles.permissions,
                        })
                        .from(authzGrants)
                        .innerJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .where(and(...conditions))
                        .orderBy(desc(authzGrants.createdAt))

                    return rows.flatMap((row) =>
                        row.roleId === null
                            ? []
                            : [
                                  assignmentRow(
                                      { ...row, roleId: row.roleId },
                                      {
                                          name: row.roleName,
                                          label: row.roleLabel,
                                          scopeKind: row.roleScope,
                                          resourceId: row.resourceId,
                                          permissions: row.rolePermissions,
                                      }
                                  ),
                              ]
                    )
                })
            })
        }

        findAssignmentById(
            id: string
        ): ReturnType<RoleRepositoryShape['findAssignmentById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({
                            id: authzGrants.id,
                            subjectType: authzGrants.subjectType,
                            subjectId: authzGrants.subjectId,
                            roleId: authzGrants.roleId,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            effect: authzGrants.effect,
                            createdAt: authzGrants.createdAt,
                            roleName: authzRoles.name,
                            roleLabel: authzRoles.label,
                            roleScope: authzRoles.scopeKind,
                            resourceId: authzRoles.resourceId,
                            rolePermissions: authzRoles.permissions,
                        })
                        .from(authzGrants)
                        .innerJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .where(
                            and(
                                eq(authzGrants.id, id),
                                isNull(authzGrants.revokedAt),
                                inArray(authzGrants.subjectType, [
                                    'user',
                                    'organization',
                                ])
                            )
                        )
                        .limit(1)
                    if (row?.roleId == null) return null
                    return assignmentRow(
                        { ...row, roleId: row.roleId },
                        {
                            name: row.roleName,
                            label: row.roleLabel,
                            scopeKind: row.roleScope,
                            resourceId: row.resourceId,
                            permissions: row.rolePermissions,
                        }
                    )
                })
            })
        }

        assign(
            input: AssignmentInput
        ): ReturnType<RoleRepositoryShape['assign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [role] = await tx
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.id, input.roleId))
                            .limit(1)
                        if (role === undefined) return null

                        // Reassignment is a replace: one live grant per (subject, role).
                        await tx
                            .update(authzGrants)
                            .set({ revokedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        authzGrants.subjectType,
                                        input.subjectType
                                    ),
                                    eq(authzGrants.subjectId, input.subjectId),
                                    eq(authzGrants.roleId, input.roleId),
                                    isNull(authzGrants.revokedAt)
                                )
                            )
                        const [created] = await tx
                            .insert(authzGrants)
                            .values({
                                subjectType: input.subjectType,
                                subjectId: input.subjectId,
                                roleId: input.roleId,
                                effect: 'allow',
                                scopeType: input.scope,
                                scopeId: input.scopeId,
                                source: 'manual',
                                grantedBy: input.grantedBy,
                            })
                            .returning()
                        if (created === undefined)
                            throw new Error('grant insert returned no row')
                        await bumpAuthzEpoch(tx)
                        return assignmentRow(
                            { ...created, roleId: input.roleId },
                            {
                                name: role.name,
                                label: role.label,
                                scopeKind: role.scopeKind,
                                resourceId: role.resourceId,
                                permissions: role.permissions,
                            }
                        )
                    })
                )
            })
        }

        unassign(id: string): ReturnType<RoleRepositoryShape['unassign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const revoked = await tx
                            .update(authzGrants)
                            .set({ revokedAt: new Date() })
                            .where(
                                and(
                                    eq(authzGrants.id, id),
                                    isNull(authzGrants.revokedAt)
                                )
                            )
                            .returning({ id: authzGrants.id })
                        if (revoked.length === 0) return 'missing' as const
                        await bumpAuthzEpoch(tx)
                        return 'revoked' as const
                    })
                )
            })
        }

        userRole(userId: string): ReturnType<RoleRepositoryShape['userRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ role: user.role })
                        .from(user)
                        .where(eq(user.id, userId))
                        .limit(1)
                    return row?.role ?? null
                })
            })
        }

        /**
         * Loads the authorization snapshot: the epoch FIRST, then the roles and assignments.
         *
         * Order matters: a write bumps the epoch in the same transaction as the role row, so an
         * epoch read before a concurrent commit yields a snapshot stamped with the OLD epoch and
         * the next check reloads it. Reading roles first could stamp new permissions with an old
         * epoch that never changes again.
         */
        loadCatalogue(): ReturnType<RoleRepositoryShape['loadCatalogue']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [epochRow] = await database.db
                        .select()
                        .from(authzEpoch)
                        .where(eq(authzEpoch.id, 'global'))
                        .limit(1)
                    const [builtIn, custom, grants] = await Promise.all([
                        database.db
                            .select({
                                name: roles.name,
                                permissions: roles.permissions,
                            })
                            .from(roles)
                            .where(eq(roles.scope, 'platform')),
                        database.db.select().from(authzRoles),
                        database.db
                            .select()
                            .from(authzGrants)
                            .where(
                                and(
                                    isNull(authzGrants.revokedAt),
                                    isNull(authzGrants.condition),
                                    isNull(authzGrants.scopeSelector),
                                    or(
                                        isNull(authzGrants.expiresAt),
                                        gt(authzGrants.expiresAt, new Date())
                                    ),
                                    or(
                                        isNull(authzGrants.notBefore),
                                        lte(authzGrants.notBefore, new Date())
                                    )
                                )
                            ),
                    ])
                    const builtInNames = new Set(builtIn.map((row) => row.name))
                    const customByName = new Map(
                        custom.flatMap((row) =>
                            row.name in SYSTEM_ROLES_TABLE ||
                            builtInNames.has(row.name)
                                ? []
                                : [[row.name, row] as const]
                        )
                    )
                    const nameById = new Map(
                        [...customByName.entries()].map(([name, row]) => [
                            row.id,
                            name,
                        ])
                    )
                    const assignments = grants.flatMap(
                        (row): CatalogueAssignment[] => {
                            if (
                                row.roleId === null ||
                                (row.subjectType !== 'user' &&
                                    row.subjectType !== 'organization') ||
                                row.scopeType === 'node_selector' ||
                                row.scopeSelector !== null
                            ) {
                                return []
                            }
                            const name = nameById.get(row.roleId)
                            if (name === undefined) return []
                            return [
                                {
                                    id: row.id,
                                    subjectType: row.subjectType,
                                    subjectId: row.subjectId,
                                    role: name,
                                    scope: {
                                        kind: row.scopeType,
                                        ...(row.scopeId === null
                                            ? {}
                                            : { id: row.scopeId }),
                                    },
                                    effect:
                                        row.effect === 'deny'
                                            ? 'deny'
                                            : 'allow',
                                },
                            ]
                        }
                    )
                    return {
                        epoch: epochRow?.value ?? 1,
                        roles: [
                            ...builtIn.map((row) => ({
                                name: row.name,
                                permissions: [...row.permissions],
                                scope: 'platform' as const,
                                resourceId: null,
                            })),
                            ...[...customByName.values()].map((row) => ({
                                name: row.name,
                                permissions: [...row.permissions],
                                scope: row.scopeKind,
                                resourceId: row.resourceId,
                            })),
                        ],
                        assignments,
                    }
                })
            })
        }
    }
}
