import { randomUUID } from 'node:crypto'

import { and, asc, eq, isNull, notInArray, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    apikey,
    passkey,
    session,
    twoFactor,
    user,
} from '@deployer/schema/global/identity/auth'
import { authzGrants, authzRoles } from '@deployer/schema/global/identity/authz'
import {
    organizationMember,
    organizationRoleBinding,
} from '@deployer/schema/global/identity/organization'
import {
    scimGroups,
    scimUsers,
    type ScimGroupRow,
    type ScimUserRow,
} from '@deployer/schema/global/identity/scim'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ScimConflict,
    ScimRepositoryFailure,
    isUniqueViolation,
} from './scim.errors'

export type ScimUserRecord = {
    readonly id: string
    readonly userId: string
    readonly organizationId: string | null
    readonly externalId: string | null
    readonly userName: string
    readonly active: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ScimGroupRecord = {
    readonly id: string
    readonly organizationId: string | null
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
        organizationId: row.organizationId ?? null,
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
        organizationId: row.organizationId ?? null,
        displayName: row.displayName,
        externalId: row.externalId,
        role: row.role,
        members: row.members,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, ScimRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new ScimRepositoryFailure({ cause })
    )
}

function attemptWrite<T>(
    operation: () => Promise<T>,
    conflictReason: string
): Effect.Effect<T, ScimRepositoryFailure | ScimConflict> {
    return fromAbortable(operation, (cause) =>
        isUniqueViolation(cause)
            ? new ScimConflict({ reason: conflictReason })
            : new ScimRepositoryFailure({ cause })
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
        id: string,
        organizationId: string | null
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByExternalId: (
        externalId: string,
        organizationId: string | null
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByUserName: (
        userName: string,
        organizationId: string | null
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findUserMappingByUserId: (
        userId: string,
        organizationId: string | null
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
    /** Every mapping in the tenant scope; the service applies the SCIM filter and paginates. */
    readonly listUserMappings: (
        organizationId: string | null
    ) => Effect.Effect<ScimUserRecord[], ScimRepositoryFailure, DatabasePort>
    readonly insertUserMapping: (input: {
        readonly userId: string
        readonly organizationId: string | null
        readonly externalId: string | null
        readonly userName: string
    }) => Effect.Effect<
        ScimUserRecord,
        ScimConflict | ScimRepositoryFailure,
        DatabasePort
    >
    readonly updateUserMapping: (
        id: string,
        input: {
            readonly externalId?: string | null
            readonly userName?: string
            readonly active?: boolean
        },
        organizationId: string | null
    ) => Effect.Effect<
        ScimUserRecord | null,
        ScimConflict | ScimRepositoryFailure,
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
    ) => Effect.Effect<void, ScimConflict | ScimRepositoryFailure, DatabasePort>
    // ── Groups ───────────────────────────────────────────────────────────────
    readonly listGroups: (
        organizationId: string | null
    ) => Effect.Effect<ScimGroupRecord[], ScimRepositoryFailure, DatabasePort>
    /** Every group, or only one tenant scope when `organizationId` is given (admin console). */
    readonly listAllGroups: (
        organizationId?: string
    ) => Effect.Effect<ScimGroupRecord[], ScimRepositoryFailure, DatabasePort>
    /** Find a group by id regardless of tenant scope (admin console). */
    readonly findGroupById: (
        id: string
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findGroup: (
        id: string,
        organizationId: string | null
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly findGroupByExternalId: (
        externalId: string,
        organizationId: string | null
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
        readonly organizationId: string | null
    }) => Effect.Effect<
        ScimGroupRecord,
        ScimConflict | ScimRepositoryFailure,
        DatabasePort
    >
    readonly updateGroup: (
        id: string,
        input: {
            readonly displayName?: string
            readonly externalId?: string | null
            readonly role?: string | null
            readonly members?: readonly string[]
        },
        organizationId: string | null
    ) => Effect.Effect<
        ScimGroupRecord | null,
        ScimConflict | ScimRepositoryFailure,
        DatabasePort
    >
    readonly deleteGroup: (
        id: string,
        organizationId: string | null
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
     * authenticating. Deactivation deletes sessions, API keys and second-factor credentials, mirroring the user
     * service's ban path.
     */
    readonly revokeUserCredentials: (
        userId: string
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    /** Ensure the SCIM-provisioned user is a member of the token's organization without clobbering a role. */
    readonly ensureOrganizationMember: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<void, ScimConflict | ScimRepositoryFailure, DatabasePort>
    /** Replace an organization-scoped group's org role binding with its current role (or delete it). */
    readonly syncGroupRoleBinding: (
        group: ScimGroupRecord
    ) => Effect.Effect<void, ScimConflict | ScimRepositoryFailure, DatabasePort>
    readonly revokeGroupRoleBindings: (
        groupId: string,
        organizationId: string
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
    /**
     * Deprovisioning removes the user's organization bindings/membership and
     * group memberships. A null scope (legacy platform token) deprovisions
     * globally; an organization token only touches its own organization.
     */
    readonly revokeUserOrganizationAccess: (
        userId: string,
        organizationId: string | null
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
}

export class ScimRepository extends Context.Service<
    ScimRepository,
    ScimRepositoryShape
>()('identity/ScimRepository') {
    static readonly live = class ScimRepositoryImpl implements ScimRepositoryShape {
        findUserMapping(
            id: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findUserMapping']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(
                            and(
                                eq(scimUsers.id, id),
                                organizationId === null
                                    ? isNull(scimUsers.organizationId)
                                    : eq(
                                          scimUsers.organizationId,
                                          organizationId
                                      )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByExternalId(
            externalId: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findUserMappingByExternalId']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(
                            and(
                                eq(scimUsers.externalId, externalId),
                                organizationId === null
                                    ? isNull(scimUsers.organizationId)
                                    : eq(
                                          scimUsers.organizationId,
                                          organizationId
                                      )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByUserName(
            userName: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findUserMappingByUserName']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(
                            and(
                                eq(scimUsers.userName, userName.toLowerCase()),
                                organizationId === null
                                    ? isNull(scimUsers.organizationId)
                                    : eq(
                                          scimUsers.organizationId,
                                          organizationId
                                      )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toUserRecord(row)
            })
        }

        findUserMappingByUserId(
            userId: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findUserMappingByUserId']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(
                            and(
                                eq(scimUsers.userId, userId),
                                organizationId === null
                                    ? isNull(scimUsers.organizationId)
                                    : eq(
                                          scimUsers.organizationId,
                                          organizationId
                                      )
                            )
                        )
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
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['listUserMappings']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimUsers)
                        .where(
                            organizationId === null
                                ? isNull(scimUsers.organizationId)
                                : eq(scimUsers.organizationId, organizationId)
                        )
                        .orderBy(asc(scimUsers.userName))
                )
                return rows.map(toUserRecord)
            })
        }

        insertUserMapping(
            input: Parameters<ScimRepositoryShape['insertUserMapping']>[0]
        ): ReturnType<ScimRepositoryShape['insertUserMapping']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attemptWrite(
                    () =>
                        db
                            .insert(scimUsers)
                            .values({
                                userId: input.userId,
                                organizationId: input.organizationId,
                                externalId: input.externalId,
                                userName: input.userName.toLowerCase(),
                            })
                            .returning(),
                    'a SCIM user with this externalId already exists'
                )
                const row = rows[0]
                if (row === undefined) {
                    throw new ScimRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toUserRecord(row)
            })
        }

        updateUserMapping(
            id: string,
            input: Parameters<ScimRepositoryShape['updateUserMapping']>[1],
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['updateUserMapping']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attemptWrite(
                    () =>
                        db
                            .update(scimUsers)
                            .set({
                                ...(input.externalId === undefined
                                    ? {}
                                    : { externalId: input.externalId }),
                                ...(input.userName === undefined
                                    ? {}
                                    : {
                                          userName:
                                              input.userName.toLowerCase(),
                                      }),
                                ...(input.active === undefined
                                    ? {}
                                    : { active: input.active }),
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(scimUsers.id, id),
                                    organizationId === null
                                        ? isNull(scimUsers.organizationId)
                                        : eq(
                                              scimUsers.organizationId,
                                              organizationId
                                          )
                                )
                            )
                            .returning(),
                    'a SCIM user with this externalId already exists'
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
                const { db } = yield* DatabasePort
                yield* attemptWrite(
                    () =>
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
                            .where(eq(user.id, userId)),
                    'a user with this email already exists'
                )
            })
        }

        listGroups(
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['listGroups']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(
                            organizationId === null
                                ? isNull(scimGroups.organizationId)
                                : eq(scimGroups.organizationId, organizationId)
                        )
                        .orderBy(asc(scimGroups.displayName))
                )
                return rows.map(toGroupRecord)
            })
        }

        listAllGroups(
            organizationId?: string
        ): ReturnType<ScimRepositoryShape['listAllGroups']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const base = db.select().from(scimGroups)
                const rows = yield* attempt(() =>
                    (organizationId === undefined
                        ? base
                        : base.where(
                              eq(scimGroups.organizationId, organizationId)
                          )
                    ).orderBy(asc(scimGroups.displayName))
                )
                return rows.map(toGroupRecord)
            })
        }

        findGroupById(
            id: string
        ): ReturnType<ScimRepositoryShape['findGroupById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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

        findGroup(
            id: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findGroup']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(
                            and(
                                eq(scimGroups.id, id),
                                organizationId === null
                                    ? isNull(scimGroups.organizationId)
                                    : eq(
                                          scimGroups.organizationId,
                                          organizationId
                                      )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toGroupRecord(row)
            })
        }

        findGroupByExternalId(
            externalId: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['findGroupByExternalId']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(scimGroups)
                        .where(
                            and(
                                eq(scimGroups.externalId, externalId),
                                organizationId === null
                                    ? isNull(scimGroups.organizationId)
                                    : eq(
                                          scimGroups.organizationId,
                                          organizationId
                                      )
                            )
                        )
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
                const { db } = yield* DatabasePort
                const rows = yield* attemptWrite(
                    () =>
                        db
                            .insert(scimGroups)
                            .values({
                                organizationId: input.organizationId,
                                displayName: input.displayName,
                                externalId: input.externalId,
                                role: input.role,
                                members: input.members,
                            })
                            .returning(),
                    'a SCIM group with this externalId already exists'
                )
                const row = rows[0]
                if (row === undefined) {
                    throw new ScimRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toGroupRecord(row)
            })
        }

        updateGroup(
            id: string,
            input: Parameters<ScimRepositoryShape['updateGroup']>[1],
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['updateGroup']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attemptWrite(
                    () =>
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
                            .where(
                                and(
                                    eq(scimGroups.id, id),
                                    organizationId === null
                                        ? isNull(scimGroups.organizationId)
                                        : eq(
                                              scimGroups.organizationId,
                                              organizationId
                                          )
                                )
                            )
                            .returning(),
                    'a SCIM group with this externalId already exists'
                )
                const row = rows[0]
                return row === undefined ? null : toGroupRecord(row)
            })
        }

        deleteGroup(
            id: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['deleteGroup']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .delete(scimGroups)
                        .where(
                            and(
                                eq(scimGroups.id, id),
                                organizationId === null
                                    ? isNull(scimGroups.organizationId)
                                    : eq(
                                          scimGroups.organizationId,
                                          organizationId
                                      )
                            )
                        )
                        .returning({ id: scimGroups.id })
                )
                return rows.length > 0
            })
        }

        platformRoleId(
            name: string
        ): ReturnType<ScimRepositoryShape['platformRoleId']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                const prefix = `scim:group:${groupId}:`
                yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                yield* attempt(() =>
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
                const { db } = yield* DatabasePort
                yield* attempt(async () => {
                    await db.delete(session).where(eq(session.userId, userId))
                    await db
                        .delete(apikey)
                        .where(eq(apikey.referenceId, userId))
                    await db.delete(passkey).where(eq(passkey.userId, userId))
                    await db
                        .delete(twoFactor)
                        .where(eq(twoFactor.userId, userId))
                    await db
                        .update(user)
                        .set({ twoFactorEnabled: false })
                        .where(eq(user.id, userId))
                })
            })
        }

        ensureOrganizationMember(
            organizationId: string,
            userId: string
        ): ReturnType<ScimRepositoryShape['ensureOrganizationMember']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attemptWrite(
                    () =>
                        db
                            .insert(organizationMember)
                            .values({
                                id: randomUUID(),
                                organizationId,
                                userId,
                                role: 'member',
                            })
                            .onConflictDoNothing(),
                    'organization membership already exists'
                )
            })
        }

        syncGroupRoleBinding(
            group: ScimGroupRecord
        ): ReturnType<ScimRepositoryShape['syncGroupRoleBinding']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const organizationId = group.organizationId
                if (organizationId === null) return
                const role = group.role
                const groupId = group.id
                yield* attemptWrite(async () => {
                    await db
                        .delete(organizationRoleBinding)
                        .where(
                            and(
                                eq(
                                    organizationRoleBinding.organizationId,
                                    organizationId
                                ),
                                eq(
                                    organizationRoleBinding.subjectType,
                                    'group'
                                ),
                                eq(organizationRoleBinding.subjectId, groupId)
                            )
                        )
                    if (role !== null) {
                        await db.insert(organizationRoleBinding).values({
                            id: randomUUID(),
                            organizationId,
                            subjectType: 'group',
                            subjectId: groupId,
                            role,
                            scopeType: 'organization',
                            scopeId: null,
                            grantedBy: null,
                        })
                    }
                }, 'an organization role binding for this group already exists')
            })
        }

        revokeGroupRoleBindings(
            groupId: string,
            organizationId: string
        ): ReturnType<ScimRepositoryShape['revokeGroupRoleBindings']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db
                        .delete(organizationRoleBinding)
                        .where(
                            and(
                                eq(
                                    organizationRoleBinding.organizationId,
                                    organizationId
                                ),
                                eq(
                                    organizationRoleBinding.subjectType,
                                    'group'
                                ),
                                eq(organizationRoleBinding.subjectId, groupId)
                            )
                        )
                )
            })
        }

        revokeUserOrganizationAccess(
            userId: string,
            organizationId: string | null
        ): ReturnType<ScimRepositoryShape['revokeUserOrganizationAccess']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(async () => {
                    await db
                        .delete(organizationRoleBinding)
                        .where(
                            and(
                                eq(organizationRoleBinding.subjectType, 'user'),
                                eq(organizationRoleBinding.subjectId, userId),
                                organizationId === null
                                    ? sql`true`
                                    : eq(
                                          organizationRoleBinding.organizationId,
                                          organizationId
                                      )
                            )
                        )
                    await db
                        .delete(organizationMember)
                        .where(
                            and(
                                eq(organizationMember.userId, userId),
                                organizationId === null
                                    ? sql`true`
                                    : eq(
                                          organizationMember.organizationId,
                                          organizationId
                                      )
                            )
                        )
                    // ponytail: prunes membership by loading scoped groups and patching the JSON arrays; move to a SQL jsonb/array predicate if group counts grow large.
                    const groups = await db
                        .select({
                            id: scimGroups.id,
                            members: scimGroups.members,
                        })
                        .from(scimGroups)
                        .where(
                            organizationId === null
                                ? sql`true`
                                : eq(scimGroups.organizationId, organizationId)
                        )
                    for (const group of groups) {
                        if (!group.members.includes(userId)) continue
                        await db
                            .update(scimGroups)
                            .set({
                                members: group.members.filter(
                                    (member) => member !== userId
                                ),
                                updatedAt: new Date(),
                            })
                            .where(eq(scimGroups.id, group.id))
                    }
                })
            })
        }
    }
}
