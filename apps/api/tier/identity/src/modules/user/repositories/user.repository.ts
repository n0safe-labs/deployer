import { randomUUID } from 'node:crypto'

import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'
import {
    account,
    apikey,
    passkey,
    pushSubscription,
    session,
    twoFactor,
    user,
    userVapidKeys,
} from '@deployer/nest-schema/global/identity/auth'
import { authAuditEvents } from '@deployer/nest-schema/global/identity/audit'
import {
    authzGrants,
    authzRoles,
} from '@deployer/nest-schema/global/identity/authz'
import { authzEpoch } from '@deployer/nest-schema/global/identity/index'
import {
    organization,
    organizationMember,
} from '@deployer/nest-schema/global/identity/organization'
import { notificationPreferences } from '@deployer/nest-schema/global/platform/notifications'
import {
    projects,
    projectCollaborators,
} from '@deployer/nest-schema/global/project/deployment'
import {
    environmentTemplates,
    environments,
    environmentVariables,
    variableTemplates,
} from '@deployer/nest-schema/global/project/environment'
import { groupGrants, groups } from '@deployer/nest-schema/global/project/group'
import {
    buildFilterCondition,
    listBuilder,
    type FilterResolvers,
} from '@deployer/shared/core/utils/drizzle-filter.utils'

import { DatabasePort } from '@identity/core/database/database.port'

import { userRules } from '../domain/user.rules'
import { UserRepositoryFailure } from '../user.failures'

import { ownerRemovalRefusal, toUser } from './user.repository.sql'
import { attempt } from './user.repository.utils'

import type { UserPage } from './user.repository.types'
import type {
    NewUser,
    OwnedResourceCounts,
    SelfExportData,
    User,
    UserPatch,
    UserSecurityRow,
    UserSessionRow,
} from '../domain/user.types'

/** The contract filter, as the list/count procedures validate it. */
type UserFilter = NonNullable<UserListInput['filter']>

/** Exhaustive over the user contract's filters: a new one breaks the build. */
const USER_FILTERS: FilterResolvers<UserFilter> = {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerified: user.emailVerified,
    role: user.role,
    banned: user.banned,
    createdAt: user.createdAt,
}

/** The repository contract, declared BEFORE the implementation. */
export type UserRepositoryShape = {
    readonly findById: (
        id: string
    ) => Effect.Effect<User | null, UserRepositoryFailure, DatabasePort>
    readonly findByEmail: (
        email: string
    ) => Effect.Effect<User | null, UserRepositoryFailure, DatabasePort>
    readonly emailExists: (
        email: string,
        excludingId?: string
    ) => Effect.Effect<boolean, UserRepositoryFailure, DatabasePort>
    readonly list: (
        query: UserListInput
    ) => Effect.Effect<UserPage, UserRepositoryFailure, DatabasePort>
    readonly count: (
        filter: UserFilter
    ) => Effect.Effect<number, UserRepositoryFailure, DatabasePort>
    /**
     * Real sign-in security facts for a set of accounts.
     *
     * One read for the whole page: the two-factor column comes from `user`, and the newest session
     * activity is `max(coalesce(session.updated_at, session.created_at))` — a session that was never
     * touched still counts from its creation. A user with no session is `null`, not "now".
     */
    readonly listSecurity: (
        userIds: readonly string[]
    ) => Effect.Effect<UserSecurityRow[], UserRepositoryFailure, DatabasePort>
    readonly insert: (
        input: NewUser & { email: string }
    ) => Effect.Effect<User, UserRepositoryFailure, DatabasePort>
    readonly update: (
        id: string,
        patch: UserPatch
    ) => Effect.Effect<User, UserRepositoryFailure, DatabasePort>
    /**
     * Update a row AND end the credentials the change invalidates, in ONE transaction (`SEC-054`).
     *
     * A session carries the role and a key resolves to one, so a demotion or a ban that commits while its credentials
     * survive leaves a live credential with the OLD authority. Two statements would leave exactly that window; one
     * transaction closes it.
     */
    readonly applySecurityChange: (
        id: string,
        patch: UserPatch
    ) => Effect.Effect<User, UserRepositoryFailure, DatabasePort>
    readonly delete: (
        id: string
    ) => Effect.Effect<void, UserRepositoryFailure, DatabasePort>

    /**
     * DSAR erasure: anonymise the user row and remove every credential in ONE
     * transaction. The id is kept so retained audit rows still have a referent;
     * the row is never the evidence, the trail is.
     */
    readonly anonymize: (
        id: string,
        pii: {
            readonly name: string
            readonly email: string
            readonly image: string | null
        }
    ) => Effect.Effect<
        {
            readonly sessions: number
            readonly apiKeys: number
            readonly passkeys: number
            readonly memberships: number
        },
        UserRepositoryFailure,
        DatabasePort
    >
    /**
     * Ends every credential a user holds: their sessions and their API keys.
     *
     * A session carries the platform role, and an API key resolves to a session of its own, so neither can outlive a ban
     * or a role change — otherwise the change waits for the credential to expire.
     */
    /**
     * The caller's own sessions and API keys, for a data export (`AUTH-032`).
     *
     * Metadata only: `session.token` and `apikey.key` are credential material and are not selected at all, so no
     * serialization mistake can leak them.
     */
    /** How many accounts hold `role` — the last-super-admin guard reads it before a self-delete. */
    readonly countByRole: (
        role: string
    ) => Effect.Effect<number, UserRepositoryFailure, DatabasePort>
    /**
     * How many ACTIVE accounts hold `role` (`SEC-081`).
     *
     * A banned account is not an owner anyone can be rescued by, so a lock-out check must not count it. The row keeps its
     * role after a ban, which is why `countByRole` alone would let the last usable owner be demoted.
     */
    readonly countActiveByRole: (
        role: string
    ) => Effect.Effect<number, UserRepositoryFailure, DatabasePort>
    /**
     * How many rows a deletion would cascade away because this account owns them, by kind.
     *
     * The six tables are the ones a person owns outright: projects, groups, environment/variable
     * records and their templates. `total` is the sum, so a screen cannot print a total that
     * disagrees with its parts.
     */
    readonly countOwnedResources: (
        userId: string
    ) => Effect.Effect<OwnedResourceCounts, UserRepositoryFailure, DatabasePort>
    readonly exportFor: (
        userId: string
    ) => Effect.Effect<SelfExportData, UserRepositoryFailure, DatabasePort>
    /** One user's sessions, newest first. No token: the row describes the credential, it is not it. */
    readonly listSessions: (
        userId: string
    ) => Effect.Effect<UserSessionRow[], UserRepositoryFailure, DatabasePort>
    /** End ONE session, scoped to its owner so a wrong id cannot reach somebody else's row. */
    readonly revokeSession: (
        userId: string,
        sessionId: string
    ) => Effect.Effect<boolean, UserRepositoryFailure, DatabasePort>
    readonly revokeCredentials: (
        id: string
    ) => Effect.Effect<void, UserRepositoryFailure, DatabasePort>
    /**
     * Store (or replace) the user's credential password.
     *
     * Better Auth keeps a password in the `credential` ACCOUNT row, not on `user`; the hash is produced by Better Auth's
     * own crypto so its sign-in verification keeps working.
     */
    readonly setPassword: (
        userId: string,
        passwordHash: string
    ) => Effect.Effect<void, UserRepositoryFailure, DatabasePort>
}

/** The column set one patch maps to. Shared by `update` and the atomic `applySecurityChange`. */
function userPatchSet(patch: UserPatch) {
    return {
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.email === undefined ? {} : { email: patch.email }),
        ...(patch.emailVerified === undefined
            ? {}
            : { emailVerified: patch.emailVerified }),
        ...(patch.role === undefined ? {} : { role: patch.role }),
        ...(patch.banned === undefined ? {} : { banned: patch.banned }),
        updatedAt: new Date(),
    }
}

/**
 * Tag and implementation together: the tag is the contract, `live` the Drizzle implementation.
 *
 * The database handle is yielded inside the method that queries with it, so this is a class the module
 * provides with `useClass` — there is no `serviceOver` closure and no factory holding the queries.
 */
export class UserRepository extends Context.Service<
    UserRepository,
    UserRepositoryShape
>()('identity/UserRepository') {
    static readonly live = class UserRepositoryImpl implements UserRepositoryShape {
        countByRole(
            role: string
        ): ReturnType<UserRepositoryShape['countByRole']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ value: count() })
                        .from(user)
                        .where(eq(user.role, role))
                    return rows[0]?.value ?? 0
                })
            })
        }

        countActiveByRole(
            role: string
        ): ReturnType<UserRepositoryShape['countActiveByRole']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ value: count() })
                        .from(user)
                        .where(
                            and(
                                eq(user.role, role),
                                // `banned` is nullable in the generated schema; an unset value is active.
                                or(eq(user.banned, false), isNull(user.banned))
                            )
                        )
                    return rows[0]?.value ?? 0
                })
            })
        }

        countOwnedResources(
            userId: string
        ): ReturnType<UserRepositoryShape['countOwnedResources']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    // One parallel read: a delete must not walk six tables serially to find out it
                    // is refused, and a failure of any read refuses the delete rather than guess.
                    const [
                        projectsOwned,
                        groupsOwned,
                        templates,
                        envs,
                        vars,
                        varTemplates,
                    ] = await Promise.all([
                        db
                            .select({ value: count() })
                            .from(projects)
                            .where(eq(projects.ownerId, userId)),
                        db
                            .select({ value: count() })
                            .from(groups)
                            .where(eq(groups.ownerId, userId)),
                        db
                            .select({ value: count() })
                            .from(environmentTemplates)
                            .where(eq(environmentTemplates.createdBy, userId)),
                        db
                            .select({ value: count() })
                            .from(environments)
                            .where(eq(environments.createdBy, userId)),
                        db
                            .select({ value: count() })
                            .from(environmentVariables)
                            .where(eq(environmentVariables.createdBy, userId)),
                        db
                            .select({ value: count() })
                            .from(variableTemplates)
                            .where(eq(variableTemplates.createdBy, userId)),
                    ])

                    const counts = {
                        projects: projectsOwned[0]?.value ?? 0,
                        groups: groupsOwned[0]?.value ?? 0,
                        environmentTemplates: templates[0]?.value ?? 0,
                        environments: envs[0]?.value ?? 0,
                        environmentVariables: vars[0]?.value ?? 0,
                        variableTemplates: varTemplates[0]?.value ?? 0,
                    }
                    return {
                        ...counts,
                        total: Object.values(counts).reduce(
                            (sum, value) => sum + value,
                            0
                        ),
                    }
                })
            })
        }

        exportFor(
            userId: string
        ): ReturnType<UserRepositoryShape['exportFor']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const AUDIT_LIMIT = 1000
                    const [
                        sessions,
                        apiKeys,
                        passkeys,
                        twoFactorRows,
                        grants,
                        organizationRows,
                        projectRows,
                        groupRows,
                        preferences,
                        pushSubscriptions,
                        auditRows,
                    ] = await Promise.all([
                        db
                            .select({
                                id: session.id,
                                createdAt: session.createdAt,
                                expiresAt: session.expiresAt,
                                ipAddress: session.ipAddress,
                                userAgent: session.userAgent,
                                impersonatedBy: session.impersonatedBy,
                            })
                            .from(session)
                            .where(eq(session.userId, userId))
                            .orderBy(desc(session.createdAt)),
                        db
                            .select({
                                id: apikey.id,
                                name: apikey.name,
                                createdAt: apikey.createdAt,
                                expiresAt: apikey.expiresAt,
                                lastUsedAt: apikey.lastRequest,
                                enabled: apikey.enabled,
                            })
                            .from(apikey)
                            .where(eq(apikey.referenceId, userId))
                            .orderBy(desc(apikey.createdAt)),
                        db
                            .select({
                                id: passkey.id,
                                name: passkey.name,
                                createdAt: passkey.createdAt,
                                deviceType: passkey.deviceType,
                                backedUp: passkey.backedUp,
                                transports: passkey.transports,
                            })
                            .from(passkey)
                            .where(eq(passkey.userId, userId))
                            .orderBy(desc(passkey.createdAt)),
                        db
                            .select({ twoFactorEnabled: user.twoFactorEnabled })
                            .from(user)
                            .where(eq(user.id, userId))
                            .limit(1),
                        db
                            .select({
                                roleName: authzRoles.name,
                                permissions: authzGrants.permissions,
                                effect: authzGrants.effect,
                                scopeType: authzGrants.scopeType,
                                scopeId: authzGrants.scopeId,
                                source: authzGrants.source,
                                createdAt: authzGrants.createdAt,
                                expiresAt: authzGrants.expiresAt,
                                revokedAt: authzGrants.revokedAt,
                            })
                            .from(authzGrants)
                            .leftJoin(
                                authzRoles,
                                eq(authzGrants.roleId, authzRoles.id)
                            )
                            .where(
                                and(
                                    eq(authzGrants.subjectType, 'user'),
                                    eq(authzGrants.subjectId, userId)
                                )
                            )
                            .orderBy(desc(authzGrants.createdAt)),
                        db
                            .select({
                                organizationId:
                                    organizationMember.organizationId,
                                organizationName: organization.name,
                                role: organizationMember.role,
                                joinedAt: organizationMember.joinedAt,
                            })
                            .from(organizationMember)
                            .leftJoin(
                                organization,
                                eq(
                                    organizationMember.organizationId,
                                    organization.id
                                )
                            )
                            .where(eq(organizationMember.userId, userId))
                            .orderBy(desc(organizationMember.joinedAt)),
                        db
                            .select({
                                projectId: projectCollaborators.projectId,
                                projectName: projects.name,
                                role: projectCollaborators.role,
                                invitedAt: projectCollaborators.invitedAt,
                                acceptedAt: projectCollaborators.acceptedAt,
                            })
                            .from(projectCollaborators)
                            .leftJoin(
                                projects,
                                eq(projectCollaborators.projectId, projects.id)
                            )
                            .where(eq(projectCollaborators.userId, userId))
                            .orderBy(desc(projectCollaborators.invitedAt)),
                        db
                            .select({
                                groupId: groupGrants.groupId,
                                groupName: groups.name,
                                role: groupGrants.role,
                                createdAt: groupGrants.createdAt,
                            })
                            .from(groupGrants)
                            .leftJoin(
                                groups,
                                eq(groupGrants.groupId, groups.id)
                            )
                            .where(
                                and(
                                    eq(groupGrants.subjectType, 'user'),
                                    eq(groupGrants.subjectId, userId)
                                )
                            )
                            .orderBy(desc(groupGrants.createdAt)),
                        db
                            .select()
                            .from(notificationPreferences)
                            .where(eq(notificationPreferences.userId, userId))
                            .limit(1),
                        db
                            .select({
                                id: pushSubscription.id,
                                endpoint: pushSubscription.endpoint,
                                deviceName: pushSubscription.deviceName,
                                userAgent: pushSubscription.userAgent,
                                isActive: pushSubscription.isActive,
                                createdAt: pushSubscription.createdAt,
                                lastUsedAt: pushSubscription.lastUsedAt,
                            })
                            .from(pushSubscription)
                            .where(eq(pushSubscription.userId, userId))
                            .orderBy(desc(pushSubscription.createdAt)),
                        db
                            .select({
                                id: authAuditEvents.id,
                                action: authAuditEvents.action,
                                actorId: authAuditEvents.actorId,
                                targetId: authAuditEvents.targetId,
                                ip: authAuditEvents.ip,
                                userAgent: authAuditEvents.userAgent,
                                detail: authAuditEvents.detail,
                                createdAt: authAuditEvents.createdAt,
                            })
                            .from(authAuditEvents)
                            .where(
                                or(
                                    eq(authAuditEvents.actorId, userId),
                                    eq(authAuditEvents.targetId, userId)
                                )
                            )
                            .orderBy(
                                desc(authAuditEvents.createdAt),
                                desc(authAuditEvents.id)
                            )
                            .limit(AUDIT_LIMIT + 1),
                    ])

                    const preference = preferences[0]
                    return {
                        sessions,
                        apiKeys: apiKeys.map((key) => ({
                            ...key,
                            enabled: key.enabled ?? true,
                        })),
                        passkeys: passkeys.map((entry) => ({
                            id: entry.id,
                            name: entry.name,
                            createdAt: entry.createdAt,
                            deviceType: entry.deviceType,
                            backedUp: entry.backedUp,
                            transports:
                                entry.transports === null ||
                                entry.transports === ''
                                    ? []
                                    : entry.transports
                                          .split(',')
                                          .map((transport) => transport.trim())
                                          .filter(
                                              (transport) => transport !== ''
                                          ),
                        })),
                        twoFactorEnabled:
                            twoFactorRows[0]?.twoFactorEnabled ?? false,
                        grants: grants.map((grant) => ({
                            ...grant,
                            permissions:
                                grant.permissions === null
                                    ? null
                                    : [...grant.permissions],
                        })),
                        organizationMemberships: organizationRows,
                        projectMemberships: projectRows,
                        groupMemberships: groupRows,
                        notificationPreferences:
                            preference === undefined
                                ? null
                                : {
                                      enabled: preference.enabled,
                                      emailEnabled: preference.emailEnabled,
                                      eventTypes: preference.eventTypes,
                                      minSeverity: preference.minSeverity,
                                      quietHoursEnabled:
                                          preference.quietHoursEnabled,
                                      quietHoursStart:
                                          preference.quietHoursStart,
                                      quietHoursEnd: preference.quietHoursEnd,
                                      quietHoursTimezone:
                                          preference.quietHoursTimezone,
                                      quietHoursAllowCritical:
                                          preference.quietHoursAllowCritical,
                                      digestCadence: preference.digestCadence,
                                      digestHour: preference.digestHour,
                                  },
                        pushSubscriptions,
                        audit: auditRows.slice(0, AUDIT_LIMIT),
                        auditTruncated: auditRows.length > AUDIT_LIMIT,
                    }
                })
            })
        }

        findById(id: string): ReturnType<UserRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(user)
                        .where(eq(user.id, id))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toUser(row)
                })
            })
        }

        findByEmail(
            email: string
        ): ReturnType<UserRepositoryShape['findByEmail']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(user)
                        .where(eq(user.email, userRules.normaliseEmail(email)))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toUser(row)
                })
            })
        }

        emailExists(
            email: string,
            excludingId?: string
        ): ReturnType<UserRepositoryShape['emailExists']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ id: user.id })
                        .from(user)
                        .where(eq(user.email, userRules.normaliseEmail(email)))
                        .limit(2)
                    return rows.some((row) => row.id !== excludingId)
                })
            })
        }

        list(query: UserListInput): ReturnType<UserRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const result = await listBuilder(query.filter)
                        .filter(USER_FILTERS)
                        .order(
                            query.sortBy,
                            query.sortDirection,
                            {
                                createdAt: user.createdAt,
                                name: user.name,
                                email: user.email,
                                updatedAt: user.updatedAt,
                            },
                            user.createdAt
                        )
                        .pagination({
                            limit: query.limit,
                            offset: query.offset,
                        })
                        .execute(db, user)

                    return {
                        data: result.data.map(toUser),
                        total: result.meta.total,
                    }
                })
            })
        }

        count(filter: UserFilter): ReturnType<UserRepositoryShape['count']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ value: count() })
                        .from(user)
                        .where(buildFilterCondition(filter, USER_FILTERS))
                    return rows[0]?.value ?? 0
                })
            })
        }

        listSecurity(
            userIds: readonly string[]
        ): ReturnType<UserRepositoryShape['listSecurity']> {
            return Effect.gen(function* () {
                if (userIds.length === 0) return []
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            userId: user.id,
                            twoFactorEnabled: user.twoFactorEnabled,
                            // `updatedAt` is set on every touch; `createdAt` is the fallback for a
                            // session that has never been updated (and for older rows).
                            lastActiveAt: sql<Date | null>`max(coalesce(${session.updatedAt}, ${session.createdAt}))`,
                        })
                        .from(user)
                        .leftJoin(session, eq(session.userId, user.id))
                        .where(inArray(user.id, [...userIds]))
                        .groupBy(user.id, user.twoFactorEnabled)

                    return rows.map((row) => ({
                        userId: row.userId,
                        // The column is nullable in the generated schema; unset means not enabled.
                        twoFactorEnabled: row.twoFactorEnabled ?? false,
                        lastActiveAt:
                            row.lastActiveAt === null
                                ? null
                                : new Date(row.lastActiveAt),
                    }))
                })
            })
        }

        insert(
            input: NewUser & { email: string }
        ): ReturnType<UserRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .insert(user)
                        .values({
                            id: crypto.randomUUID(),
                            name: input.name,
                            email: input.email,
                            image: input.image ?? null,
                            emailVerified: false,
                            // `role` is a projection written by `Grants` (`AUTH-052`), never at insert:
                            // the column takes the schema default (the baseline) until a grant says otherwise.
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .returning()

                    const row = rows[0]
                    if (row === undefined)
                        throw new Error('insert into user returned no row')
                    return toUser(row)
                })
            })
        }

        update(
            id: string,
            patch: UserPatch
        ): ReturnType<UserRepositoryShape['update']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .update(user)
                        .set(userPatchSet(patch))
                        .where(eq(user.id, id))
                        .returning()

                    const row = rows[0]
                    if (row === undefined)
                        throw new Error(
                            `user ${id} disappeared between read and write`
                        )
                    return toUser(row)
                })
            })
        }

        delete(id: string): ReturnType<UserRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        // Lock the owners first: a concurrent demotion of the OTHER owner waits here, so two deletes
                        // cannot each see "one remains" and both commit (`SEC-081`).
                        const owners = await tx
                            .select({ id: user.id })
                            .from(user)
                            .where(
                                and(
                                    eq(user.role, 'superAdmin'),
                                    or(
                                        eq(user.banned, false),
                                        isNull(user.banned)
                                    )
                                )
                            )
                            .for('update')
                        const refusal = ownerRemovalRefusal({
                            ownerIds: owners.map((owner) => owner.id),
                            targetId: id,
                            // A delete removes the account outright.
                            patch: { role: 'user', banned: true },
                        })
                        if (refusal !== null) throw new Error(refusal)

                        await tx.delete(user).where(eq(user.id, id))
                    })
                )
            })
        }

        anonymize(
            id: string,
            pii: {
                readonly name: string
                readonly email: string
                readonly image: string | null
            }
        ): ReturnType<UserRepositoryShape['anonymize']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const updated = await tx
                            .update(user)
                            .set({
                                name: pii.name,
                                email: pii.email,
                                image: pii.image,
                                // A pseudonymous row must not keep authority: no
                                // credential survives, and a deleted account must
                                // not count as an active administrator.
                                role: 'user',
                                banned: true,
                                banReason: 'DSAR erasure',
                                updatedAt: new Date(),
                            })
                            .where(eq(user.id, id))
                            .returning({ id: user.id })
                        if (updated[0] === undefined) {
                            throw new Error(`user ${id} no longer exists`)
                        }

                        const sessions = await tx
                            .delete(session)
                            .where(eq(session.userId, id))
                            .returning({ id: session.id })
                        const apiKeys = await tx
                            .delete(apikey)
                            .where(eq(apikey.referenceId, id))
                            .returning({ id: apikey.id })
                        const passkeys = await tx
                            .delete(passkey)
                            .where(eq(passkey.userId, id))
                            .returning({ id: passkey.id })
                        const memberships = await tx
                            .delete(organizationMember)
                            .where(eq(organizationMember.userId, id))
                            .returning({ id: organizationMember.id })
                        // Credential material with no evidentiary value: password/OAuth
                        // accounts, TOTP secrets, delivery keys and device endpoints.
                        await tx.delete(account).where(eq(account.userId, id))
                        await tx
                            .delete(twoFactor)
                            .where(eq(twoFactor.userId, id))
                        await tx
                            .delete(userVapidKeys)
                            .where(eq(userVapidKeys.userId, id))
                        await tx
                            .delete(pushSubscription)
                            .where(eq(pushSubscription.userId, id))

                        return {
                            sessions: sessions.length,
                            apiKeys: apiKeys.length,
                            passkeys: passkeys.length,
                            memberships: memberships.length,
                        }
                    })
                )
            })
        }

        setPassword(
            userId: string,
            passwordHash: string
        ): ReturnType<UserRepositoryShape['setPassword']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const existing = await db
                        .select({ id: account.id })
                        .from(account)
                        .where(eq(account.userId, userId))
                        .limit(1)
                    const row = existing[0]
                    if (row === undefined) {
                        await db.insert(account).values({
                            id: randomUUID(),
                            accountId: userId,
                            providerId: 'credential',
                            userId,
                            password: passwordHash,
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        return
                    }
                    await db
                        .update(account)
                        .set({ password: passwordHash, updatedAt: new Date() })
                        .where(eq(account.id, row.id))
                })
            })
        }

        applySecurityChange(
            id: string,
            patch: UserPatch
        ): ReturnType<UserRepositoryShape['applySecurityChange']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        // Serialise owner removal on the owner rows themselves: the service's pre-check is the friendly
                        // refusal, this is the atomic one (`SEC-081`).
                        const owners = await tx
                            .select({ id: user.id })
                            .from(user)
                            .where(
                                and(
                                    eq(user.role, 'superAdmin'),
                                    or(
                                        eq(user.banned, false),
                                        isNull(user.banned)
                                    )
                                )
                            )
                            .for('update')
                        const refusal = ownerRemovalRefusal({
                            ownerIds: owners.map((owner) => owner.id),
                            targetId: id,
                            patch,
                        })
                        if (refusal !== null) throw new Error(refusal)

                        const rows = await tx
                            .update(user)
                            .set(userPatchSet(patch))
                            .where(eq(user.id, id))
                            .returning()

                        const row = rows[0]
                        if (row === undefined)
                            throw new Error(`user "${id}" was not found`)

                        // A role change is a grant change: bump the catalogue epoch in the SAME transaction, so no
                        // reader can load the new role with the old epoch (or the reverse) and cache the mismatch
                        // (`SEC-055`).
                        if (patch.role !== undefined) {
                            await tx
                                .insert(authzEpoch)
                                .values({ id: 'global', value: 1 })
                                .onConflictDoUpdate({
                                    target: authzEpoch.id,
                                    set: {
                                        value: sql`${authzEpoch.value} + 1`,
                                        updatedAt: new Date(),
                                    },
                                })
                        }

                        // A role change invalidates every session; a ban additionally invalidates every key. An unban
                        // invalidates nothing, so signing back in still works.
                        if (patch.role !== undefined || patch.banned === true) {
                            await tx
                                .delete(session)
                                .where(eq(session.userId, id))
                            await tx
                                .delete(apikey)
                                .where(eq(apikey.referenceId, id))
                        }

                        return toUser(row)
                    })
                )
            })
        }

        listSessions(
            userId: string
        ): ReturnType<UserRepositoryShape['listSessions']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            id: session.id,
                            createdAt: session.createdAt,
                            expiresAt: session.expiresAt,
                            ipAddress: session.ipAddress,
                            userAgent: session.userAgent,
                            impersonatedBy: session.impersonatedBy,
                        })
                        .from(session)
                        .where(eq(session.userId, userId))
                        .orderBy(desc(session.createdAt))
                    return rows
                })
            })
        }

        revokeSession(
            userId: string,
            sessionId: string
        ): ReturnType<UserRepositoryShape['revokeSession']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const deleted = await db
                        .delete(session)
                        .where(
                            and(
                                eq(session.id, sessionId),
                                eq(session.userId, userId)
                            )
                        )
                        .returning({ id: session.id })
                    return deleted.length > 0
                })
            })
        }

        revokeCredentials(
            id: string
        ): ReturnType<UserRepositoryShape['revokeCredentials']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    await db.delete(session).where(eq(session.userId, id))
                    await db.delete(apikey).where(eq(apikey.referenceId, id))
                })
            })
        }
    }
}
