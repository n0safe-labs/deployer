import { and, asc, eq, like, notInArray, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { apikey, session, user } from '@deployer/schema/global/identity/auth'
import { authzGrants, authzRoles } from '@deployer/schema/global/identity/authz'
import {
    scimGroups,
    scimUsers,
    type ScimGroupRow,
    type ScimUserRow,
} from '@deployer/schema/global/identity/scim'

import {
    DatabasePort,
    storage,
    StorageFailure,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ScimRepositoryFailure } from './scim.errors'

export type ScimUserRecord = {
    readonly id: string
    readonly userId: string
    readonly externalId: string | null
    readonly userName: string
    readonly active: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ScimGroupRecord = {
    readonly id: string
    readonly displayName: string
    readonly externalId: string | null
    readonly role: string | null
    readonly members: readonly string[]
    readonly createdAt: Date
    readonly updatedAt: Date
}

function toUserRecord(row: ScimUserRow): ScimUserRecord {
    return {
        id: row.id,
        userId: row.userId,
        externalId: row.externalId,
        userName: row.userName,
        active: row.active,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toGroupRecord(row: ScimGroupRow): ScimGroupRecord {
    return {
        id: row.id,
        displayName: row.displayName,
        externalId: row.externalId,
        role: row.role,
        members: row.members,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRepositoryFailure(cause: unknown): ScimRepositoryFailure {
    const underlying = cause instanceof StorageFailure ? cause.cause : cause
    return underlying instanceof ScimRepositoryFailure
        ? underlying
        : new ScimRepositoryFailure({ cause: underlying })
}

/** One Effect query boundary; driver errors become the typed failure. */
function attempt<A, E, R>(
    database: DatabaseShape,
    operation: (db: DatabaseShape['db']) => Effect.Effect<A, E, R>
): Effect.Effect<A, ScimRepositoryFailure, R> {
    return storage(database, operation).pipe(
        Effect.mapError(toRepositoryFailure)
    )
}

export type ScimUserWrite = {
    readonly name: string
    readonly email: string
    readonly emailVerified: boolean
    readonly role?: string
}

export type ScimRepositoryShape = {
    // ── Users ────────────────────────────────────────────────────────────────
    readonly findUserMapping: (
        id: string
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByExternalId: (
        externalId: string
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByUserName: (
        userName: string
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByUserId: (
        userId: string
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    /** The local account behind a mapping, for rendering the SCIM resource. */
    readonly localUser: (userId: string) => Effect.Effect<
        {
            readonly name: string
            readonly email: string
            readonly emailVerified: boolean
        } | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly listUserMappings: (
        startIndex: number,
        count: number,
        filter: string | undefined
    ) => Effect.Effect<
        { readonly rows: ScimUserRecord[]; readonly total: number },
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly insertUserMapping: (input: {
        readonly userId: string
        readonly externalId: string | null
        readonly userName: string
    }) => Effect.Effect<ScimUserRecord, ScimRepositoryFailure, DatabasePort>
    readonly updateUserMapping: (
        id: string,
        input: {
            readonly externalId?: string | null
            readonly userName?: string
            readonly active?: boolean
        }
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly updateLocalUser: (
        userId: string,
        input: {
            readonly name?: string
            readonly email?: string
            readonly emailVerified?: boolean
            readonly role?: string
            readonly banned?: boolean
        }
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    // ── Groups ───────────────────────────────────────────────────────────────
    readonly listGroups: (
        startIndex: number,
        count: number,
        filter: string | undefined
    ) => Effect.Effect<
        { readonly rows: ScimGroupRecord[]; readonly total: number },
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findGroup: (
        id: string
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findGroupByExternalId: (
        externalId: string
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly insertGroup: (input: {
        readonly displayName: string
        readonly externalId: string | null
        readonly role: string | null
        readonly members: readonly string[]
    }) => Effect.Effect<ScimGroupRecord, ScimRepositoryFailure, DatabasePort>
    readonly updateGroup: (
        id: string,
        input: {
            readonly displayName?: string
            readonly externalId?: string | null
            readonly role?: string | null
            readonly members?: readonly string[]
        }
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly deleteGroup: (
        id: string
    ) => Effect.Effect<boolean, ScimRepositoryFailure, DatabasePort>
    // ── Grants ───────────────────────────────────────────────────────────────
    readonly platformRoleId: (
        name: string
    ) => Effect.Effect<string | null, ScimRepositoryFailure, DatabasePort>
    /** Idempotent: the dedupe key is the guard, so a replayed SCIM PATCH never duplicates a grant. */
    readonly grantRole: (input: {
        readonly userId: string
        readonly roleId: string
        readonly dedupeKey: string
        readonly grantedBy: string | null
    }) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    readonly revokeGrant: (
        dedupeKey: string
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    /** Revoke every grant a group still has that is not in `keep`. */
    readonly revokeGroupGrantsExcept: (
        groupId: string,
        keep: readonly string[]
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    /** Deactivation revokes every SCIM-sourced grant the account holds. */
    readonly revokeUserGrants: (
        userId: string
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    /**
     * End every credential a deprovisioned account holds (`SEC-081`).
     *
     * Better Auth checks `banned` when a session is CREATED, so a ban alone leaves existing sessions and API keys
     * authenticating. Deactivation deletes both rows, mirroring the user service's ban path.
     */
    readonly revokeUserCredentials: (
        userId: string
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
}

export class ScimRepository extends Context.Service<
    ScimRepository,
    ScimRepositoryShape
>()('identity/ScimRepository') {
    static readonly live = class ScimRepositoryImpl implements ScimRepositoryShape {
        findUserMapping(
            id: string
        ): ReturnType<ScimRepositoryShape['findUserMapping']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(eq(scimUsers.id, id))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByExternalId(
            externalId: string
        ): ReturnType<ScimRepositoryShape['findUserMappingByExternalId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(eq(scimUsers.externalId, externalId))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByUserName(
            userName: string
        ): ReturnType<ScimRepositoryShape['findUserMappingByUserName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(eq(scimUsers.userName, userName.toLowerCase()))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByUserId(
            userId: string
        ): ReturnType<ScimRepositoryShape['findUserMappingByUserId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(eq(scimUsers.userId, userId))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        localUser(
            userId: string
        ): ReturnType<ScimRepositoryShape['localUser']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select({
                            name: user.name,
                            email: user.email,
                            emailVerified: user.emailVerified,
                        })
                        .from(user)
                        .where(eq(user.id, userId))
                        .limit(1)
                )
                return rows[0] ?? null
            })
        }

        listUserMappings(
            startIndex: number,
            count: number,
            filter: string | undefined
        ): ReturnType<ScimRepositoryShape['listUserMappings']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const needle = filter?.trim().toLowerCase() ?? ''
                const where =
                    needle === ''
                        ? undefined
                        : or(
                              like(
                                  sql`lower(${scimUsers.userName})`,
                                  `%${needle}%`
                              ),
                              like(
                                  sql`lower(${scimUsers.externalId})`,
                                  `%${needle}%`
                              )
                          )
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(where)
                        .orderBy(asc(scimUsers.userName))
                        .limit(Math.min(count, 1000))
                        .offset(Math.max(startIndex - 1, 0))
                )
                const totals = yield* attempt(database, (db) =>
                    db
                        .select({ value: sql<number>`count(*)::int` })
                        .from(scimUsers)
                        .where(where)
                )
                return {
                    rows: rows.map(toUserRecord),
                    total: totals[0]?.value ?? 0,
                }
            })
        }

        insertUserMapping(
            input: Parameters<ScimRepositoryShape['insertUserMapping']>[0]
        ): ReturnType<ScimRepositoryShape['insertUserMapping']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .insert(scimUsers)
                        .values({
                            userId: input.userId,
                            externalId: input.externalId,
                            userName: input.userName.toLowerCase(),
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new ScimRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toUserRecord(row)
            })
        }

        updateUserMapping(
            id: string,
            input: Parameters<ScimRepositoryShape['updateUserMapping']>[1]
        ): ReturnType<ScimRepositoryShape['updateUserMapping']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .update(scimUsers)
                        .set({
                            ...(input.externalId === undefined
                                ? {}
                                : { externalId: input.externalId }),
                            ...(input.userName === undefined
                                ? {}
                                : { userName: input.userName.toLowerCase() }),
                            ...(input.active === undefined
                                ? {}
                                : { active: input.active }),
                            updatedAt: new Date(),
                        })
                        .where(eq(scimUsers.id, id))
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        updateLocalUser(
            userId: string,
            input: Parameters<ScimRepositoryShape['updateLocalUser']>[1]
        ): ReturnType<ScimRepositoryShape['updateLocalUser']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    db
                        .update(user)
                        .set({
                            ...(input.name === undefined
                                ? {}
                                : { name: input.name }),
                            ...(input.email === undefined
                                ? {}
                                : { email: input.email.toLowerCase() }),
                            ...(input.emailVerified === undefined
                                ? {}
                                : { emailVerified: input.emailVerified }),
                            ...(input.role === undefined
                                ? {}
                                : { role: input.role }),
                            ...(input.banned === undefined
                                ? {}
                                : { banned: input.banned }),
                            updatedAt: new Date(),
                        })
                        .where(eq(user.id, userId))
                )
            })
        }

        listGroups(
            startIndex: number,
            count: number,
            filter: string | undefined
        ): ReturnType<ScimRepositoryShape['listGroups']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const needle = filter?.trim().toLowerCase() ?? ''
                const where =
                    needle === ''
                        ? undefined
                        : like(
                              sql`lower(${scimGroups.displayName})`,
                              `%${needle}%`
                          )
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(where)
                        .orderBy(asc(scimGroups.displayName))
                        .limit(Math.min(count, 1000))
                        .offset(Math.max(startIndex - 1, 0))
                )
                const totals = yield* attempt(database, (db) =>
                    db
                        .select({ value: sql<number>`count(*)::int` })
                        .from(scimGroups)
                        .where(where)
                )
                return {
                    rows: rows.map(toGroupRecord),
                    total: totals[0]?.value ?? 0,
                }
            })
        }

        findGroup(id: string): ReturnType<ScimRepositoryShape['findGroup']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(eq(scimGroups.id, id))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toGroupRecord(row)
            })
        }

        findGroupByExternalId(
            externalId: string
        ): ReturnType<ScimRepositoryShape['findGroupByExternalId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(eq(scimGroups.externalId, externalId))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toGroupRecord(row)
            })
        }

        insertGroup(
            input: Parameters<ScimRepositoryShape['insertGroup']>[0]
        ): ReturnType<ScimRepositoryShape['insertGroup']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .insert(scimGroups)
                        .values({
                            displayName: input.displayName,
                            externalId: input.externalId,
                            role: input.role,
                            members: input.members,
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new ScimRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toGroupRecord(row)
            })
        }

        updateGroup(
            id: string,
            input: Parameters<ScimRepositoryShape['updateGroup']>[1]
        ): ReturnType<ScimRepositoryShape['updateGroup']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .update(scimGroups)
                        .set({
                            ...(input.displayName === undefined
                                ? {}
                                : { displayName: input.displayName }),
                            ...(input.externalId === undefined
                                ? {}
                                : { externalId: input.externalId }),
                            ...(input.role === undefined
                                ? {}
                                : { role: input.role }),
                            ...(input.members === undefined
                                ? {}
                                : { members: input.members }),
                            updatedAt: new Date(),
                        })
                        .where(eq(scimGroups.id, id))
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toGroupRecord(row)
            })
        }

        deleteGroup(
            id: string
        ): ReturnType<ScimRepositoryShape['deleteGroup']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .delete(scimGroups)
                        .where(eq(scimGroups.id, id))
                        .returning({ id: scimGroups.id })
                )
                return rows.length > 0
            })
        }

        platformRoleId(
            name: string
        ): ReturnType<ScimRepositoryShape['platformRoleId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select({ id: authzRoles.id })
                        .from(authzRoles)
                        .where(
                            and(
                                eq(authzRoles.name, name),
                                eq(authzRoles.scopeKind, 'platform')
                            )
                        )
                        .limit(1)
                )
                return rows[0]?.id ?? null
            })
        }

        grantRole(
            input: Parameters<ScimRepositoryShape['grantRole']>[0]
        ): ReturnType<ScimRepositoryShape['grantRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    db
                        .insert(authzGrants)
                        .values({
                            subjectType: 'user',
                            subjectId: input.userId,
                            roleId: input.roleId,
                            effect: 'allow',
                            scopeType: 'platform',
                            scopeId: null,
                            source: 'scim',
                            grantedBy: input.grantedBy,
                            dedupeKey: input.dedupeKey,
                        })
                        .onConflictDoNothing({
                            target: authzGrants.dedupeKey,
                        })
                )
            })
        }

        revokeGrant(
            dedupeKey: string
        ): ReturnType<ScimRepositoryShape['revokeGrant']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    db
                        .update(authzGrants)
                        .set({ revokedAt: new Date() })
                        .where(
                            and(
                                eq(authzGrants.dedupeKey, dedupeKey),
                                sql`${authzGrants.revokedAt} is null`
                            )
                        )
                )
            })
        }

        revokeGroupGrantsExcept(
            groupId: string,
            keep: readonly string[]
        ): ReturnType<ScimRepositoryShape['revokeGroupGrantsExcept']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const prefix = `scim:group:${groupId}:`
                yield* attempt(database, (db) =>
                    db
                        .update(authzGrants)
                        .set({ revokedAt: new Date() })
                        .where(
                            and(
                                sql`${authzGrants.dedupeKey} like ${`${prefix}%`}`,
                                sql`${authzGrants.revokedAt} is null`,
                                keep.length === 0
                                    ? sql`true`
                                    : notInArray(authzGrants.dedupeKey, [
                                          ...keep,
                                      ])
                            )
                        )
                )
            })
        }

        revokeUserGrants(
            userId: string
        ): ReturnType<ScimRepositoryShape['revokeUserGrants']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    db
                        .update(authzGrants)
                        .set({ revokedAt: new Date() })
                        .where(
                            and(
                                eq(authzGrants.subjectType, 'user'),
                                eq(authzGrants.subjectId, userId),
                                eq(authzGrants.source, 'scim'),
                                sql`${authzGrants.revokedAt} is null`
                            )
                        )
                )
            })
        }

        revokeUserCredentials(
            userId: string
        ): ReturnType<ScimRepositoryShape['revokeUserCredentials']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
                            .delete(session)
                            .where(eq(session.userId, userId))
                        yield* db
                            .delete(apikey)
                            .where(eq(apikey.referenceId, userId))
                    })
                )
            })
        }
    }
}
