import {
    and,
    asc,
    count,
    desc,
    eq,
    isNull,
    notExists,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { ScopeKind } from '@deployer/auth/authz'
import {
    authzEpoch,
    roles,
    user,
} from '@deployer/nest-schema/global/identity/index'

import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

/** One role, as the table stores it. */
export type RoleRow = {
    readonly id: string
    readonly name: string
    readonly scope: ScopeKind
    readonly rank: number
    readonly label: string
    readonly description: string | null
    readonly color: string | null
    readonly isSystem: boolean
    readonly permissions: string[]
}

/** A role without its generated id: what the seed and a custom-role editor write. */
export type RoleSeedRow = Omit<RoleRow, 'id'>

export type RoleRepositoryShape = {
    readonly list: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleRow[], never, DatabasePort>
    /**
     * Whether `name` is a platform role this deployment knows.
     *
     * The seed is the source of truth for what exists, so a request naming a role that was removed is refused here
     * rather than written into `user.role` as a string nothing can interpret.
     */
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
    /**
     * The platform role a `user.role` string names, with the permissions it grants.
     *
     * The grants path reads this rather than the snapshot: it must cap a grant by what the role REALLY holds, and a
     * stale or not-yet-loaded snapshot would resolve a custom role to "no permissions" — which passes every subset
     * check (`SEC-054`).
     */
    readonly findPlatformByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly create: (
        row: RoleSeedRow
    ) => Effect.Effect<RoleRow, never, DatabasePort>
    /** Only the fields a custom role may change: the name is what `user.role` stores. */
    readonly update: (
        id: string,
        patch: RolePatch
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    /**
     * `deleted` when the row went, `held` when an account still uses the name (the conditional
     * DELETE refused), `missing` when there was no such role.
     */
    readonly delete: (
        id: string
    ) => Effect.Effect<'deleted' | 'held' | 'missing', never, DatabasePort>
    /** Every platform role with its permissions, for the authorization snapshot (`SEC-055`). */
    readonly loadCatalogue: () => Effect.Effect<
        {
            epoch: number
            roles: { name: string; permissions: readonly string[] }[]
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
                rows.map((row) => ({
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

/** The table row as the domain reads it. */
function toRoleRow(row: typeof roles.$inferSelect): RoleRow {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope as ScopeKind,
        rank: row.rank,
        label: row.label,
        description: row.description,
        color: row.color,
        isSystem: row.isSystem,
        permissions: [...row.permissions],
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
                    const rows = await database.db
                        .select({ id: roles.id })
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    return rows.length > 0
                })
            })
        }

        list(scope?: ScopeKind): ReturnType<RoleRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const rows = await database.db
                        .select()
                        .from(roles)
                        .where(
                            scope === undefined
                                ? undefined
                                : eq(roles.scope, scope)
                        )
                        // Highest rank first: the picker reads the strongest role at the top, and `platform` sorts before the rest.
                        .orderBy(
                            asc(roles.scope),
                            desc(roles.rank),
                            asc(roles.name)
                        )

                    return rows.map((row) => ({
                        id: row.id,
                        name: row.name,
                        scope: row.scope as ScopeKind,
                        rank: row.rank,
                        label: row.label,
                        description: row.description,
                        color: row.color,
                        isSystem: row.isSystem,
                        // Copied into a mutable array: the contract's output type is `string[]`, and a `readonly` mismatch here
                        // poisons the handler's inferred requirements (`any`), which the boot gate then refuses.
                        permissions: [...row.permissions],
                    }))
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
                    const [row] = await database.db
                        .select()
                        .from(roles)
                        .where(eq(roles.id, id))
                        .limit(1)
                    return row === undefined ? null : toRoleRow(row)
                })
            })
        }

        findPlatformByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findPlatformByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select()
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toRoleRow(row)
                })
            })
        }

        create(row: RoleSeedRow): ReturnType<RoleRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [created] = await tx
                            .insert(roles)
                            .values({
                                ...row,
                                permissions: [...row.permissions],
                            })
                            .returning()
                        if (created === undefined)
                            throw new Error('role insert returned no row')
                        // The row and its epoch bump are one commit (see `bumpAuthzEpoch`).
                        await bumpAuthzEpoch(tx)
                        return toRoleRow(created)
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
                        return toRoleRow(updated)
                    })
                )
            })
        }

        /**
         * Delete a custom role, refusing while an account still holds it — as ONE statement.
         *
         * The service's count is a friendly read; this is the guard. `NOT EXISTS (… user.role = roles.name)`
         * is evaluated inside the DELETE, so a grant committed between a read and the delete cannot
         * leave `user.role` naming a role that no longer exists (every capability check for that
         * account would then silently deny).
         */
        delete(id: string): ReturnType<RoleRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const deleted = await tx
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
                        if (deleted.length > 0) {
                            await bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [existing] = await tx
                            .select({ id: roles.id })
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        return existing === undefined
                            ? ('missing' as const)
                            : ('held' as const)
                    })
                )
            })
        }

        /**
         * Loads the authorization snapshot: the epoch FIRST, then the roles.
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
                    const rows = await database.db
                        .select({
                            name: roles.name,
                            permissions: roles.permissions,
                        })
                        .from(roles)
                        .where(eq(roles.scope, 'platform'))
                    return {
                        epoch: epochRow?.value ?? 1,
                        roles: rows.map((row) => ({
                            name: row.name,
                            permissions: [...row.permissions],
                        })),
                    }
                })
            })
        }
    }
}

/** The fields an update may change. */
export type RolePatch = {
    readonly rank?: number
    readonly label?: string
    readonly description?: string | null
    readonly color?: string | null
    readonly permissions?: readonly string[]
}
