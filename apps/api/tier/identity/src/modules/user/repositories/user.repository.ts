import { randomUUID } from 'node:crypto'

import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import {
    account,
    apikey,
    passkey,
    pushSubscription,
    session,
    twoFactor,
    user,
    userVapidKeys,
} from '@deployer/schema/global/identity/auth'
import { authzGrants, authzRoles } from '@deployer/schema/global/identity/authz'
import { authzEpoch } from '@deployer/schema/global/identity/index'
import {
    organization,
    organizationMember,
} from '@deployer/schema/global/identity/organization'
import { notificationPreferences } from '@deployer/schema/global/platform/notifications'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import {
    buildFilterCondition,
    listBuilder,
    type FilterResolvers,
} from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import {
    DatabasePort,
    databaseTransaction,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { userRules } from '../domain/user.rules'
import { UserRepositoryFailure } from '../user.failures'

import { ownerRemovalRefusal, toUser } from './user.repository.sql'
import { mapUserRepositoryFailure } from './user.repository.utils'

import type { GlobalTransaction } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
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
    /**
     * Store a new password AND revoke every session/API key AND bump the global
     * authorization epoch in ONE transaction. Admin password changes cannot leave a
     * live short-lived session token minted under the old epoch.
     */
    readonly setPasswordAndRevokeCredentials: (
        userId: string,
        passwordHash: string
    ) => Effect.Effect<void, UserRepositoryFailure, DatabasePort>
}

/**
 * Bump the global authorization epoch inside the caller's transaction.
 *
 * Session/API-key revocation and the epoch bump must commit together: a deleted session
 * whose epoch did not move leaves an already-minted short-lived session token verifiable
 * until its TTL expires. The bump is monotonic in SQL (`value + 1`) so concurrent writers
 * both land. A missing row becomes `1`, invalidating tokens minted against implicit `0`.
 */
function bumpAuthzEpoch(db: Pick<GlobalTransaction, 'insert'>) {
    return db
        .insert(authzEpoch)
        .values({ id: 'global', value: 1 })
        .onConflictDoUpdate({
            target: authzEpoch.id,
            set: { value: sql`${authzEpoch.value} + 1`, updatedAt: new Date() },
        })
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
        constructor(private readonly peer?: PeerReads) {}

        countByRole(
            role: string
        ): ReturnType<UserRepositoryShape['countByRole']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({ value: count() })
                                .from(user)
                                .where(eq(user.role, role))
                            return rows[0]?.value ?? 0
                        })
                    )
                })
            )
        }

        countActiveByRole(
            role: string
        ): ReturnType<UserRepositoryShape['countActiveByRole']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({ value: count() })
                                .from(user)
                                .where(
                                    and(
                                        eq(user.role, role),
                                        // `banned` is nullable in the generated schema; an unset value is active.
                                        or(
                                            eq(user.banned, false),
                                            isNull(user.banned)
                                        )
                                    )
                                )
                            return rows[0]?.value ?? 0
                        })
                    )
                })
            )
        }

        countOwnedResources(
            userId: string
        ): ReturnType<UserRepositoryShape['countOwnedResources']> {
            const peerReads = this.peer
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const peer = yield* requirePeerReads(peerReads)
                    const { counts } = yield* peer.call(
                        'project',
                        projectInternalReadsContract,
                        (client) => client.userOwnedResources({ userId })
                    )
                    return counts
                })
            )
        }

        exportFor(
            userId: string
        ): ReturnType<UserRepositoryShape['exportFor']> {
            const peerReads = this.peer
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const peer = yield* requirePeerReads(peerReads)
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const AUDIT_LIMIT = 1000
                            const [
                                sessions,
                                apiKeys,
                                passkeys,
                                twoFactorRows,
                                grants,
                                organizationRows,
                                memberships,
                                preferences,
                                pushSubscriptions,
                                auditRows,
                            ] = yield* Effect.all(
                                [
                                    db
                                        .select({
                                            id: session.id,
                                            createdAt: session.createdAt,
                                            expiresAt: session.expiresAt,
                                            ipAddress: session.ipAddress,
                                            userAgent: session.userAgent,
                                            impersonatedBy:
                                                session.impersonatedBy,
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
                                        .select({
                                            twoFactorEnabled:
                                                user.twoFactorEnabled,
                                        })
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
                                            eq(
                                                authzGrants.roleId,
                                                authzRoles.id
                                            )
                                        )
                                        .where(
                                            and(
                                                eq(
                                                    authzGrants.subjectType,
                                                    'user'
                                                ),
                                                eq(
                                                    authzGrants.subjectId,
                                                    userId
                                                )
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
                                        .where(
                                            eq(
                                                organizationMember.userId,
                                                userId
                                            )
                                        )
                                        .orderBy(
                                            desc(organizationMember.joinedAt)
                                        ),
                                    peer.call(
                                        'project',
                                        projectInternalReadsContract,
                                        (client) =>
                                            client.userExportMemberships({
                                                userId,
                                            })
                                    ),
                                    db
                                        .select()
                                        .from(notificationPreferences)
                                        .where(
                                            eq(
                                                notificationPreferences.userId,
                                                userId
                                            )
                                        )
                                        .limit(1),
                                    db
                                        .select({
                                            id: pushSubscription.id,
                                            endpoint: pushSubscription.endpoint,
                                            deviceName: pushSubscription.deviceName,
                                            userAgent: pushSubscription.userAgent,
                                            isActive: pushSubscription.isActive,
                                            createdAt: pushSubscription.createdAt,
                                            lastUsedAt:
                                                pushSubscription.lastUsedAt,
                                        })
                                        .from(pushSubscription)
                                        .where(
                                            eq(pushSubscription.userId, userId)
                                        )
                                        .orderBy(
                                            desc(pushSubscription.createdAt)
                                        ),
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
                                                eq(
                                                    authAuditEvents.actorId,
                                                    userId
                                                ),
                                                eq(
                                                    authAuditEvents.targetId,
                                                    userId
                                                )
                                            )
                                        )
                                        .orderBy(
                                            desc(authAuditEvents.createdAt),
                                            desc(authAuditEvents.id)
                                        )
                                        .limit(AUDIT_LIMIT + 1),
                                ],
                                { concurrency: 'unbounded' }
                            )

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
                                                  .map((transport) =>
                                                      transport.trim()
                                                  )
                                                  .filter(
                                                      (transport) =>
                                                          transport !== ''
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
                                projectMemberships:
                                    memberships.projectMemberships.map(
                                        (row) => ({
                                            projectId: row.projectId,
                                            projectName: row.projectName,
                                            role: row.role,
                                            invitedAt: row.invitedAt,
                                            acceptedAt: row.acceptedAt,
                                        })
                                    ),
                                groupMemberships:
                                    memberships.groupMemberships.map((row) => ({
                                        groupId: row.groupId,
                                        groupName: row.groupName,
                                        role: row.role,
                                        createdAt: row.createdAt,
                                    })),
                                notificationPreferences:
                                    preference === undefined
                                        ? null
                                        : {
                                              enabled: preference.enabled,
                                              emailEnabled:
                                                  preference.emailEnabled,
                                              eventTypes: preference.eventTypes,
                                              minSeverity:
                                                  preference.minSeverity,
                                              quietHoursEnabled:
                                                  preference.quietHoursEnabled,
                                              quietHoursStart:
                                                  preference.quietHoursStart,
                                              quietHoursEnd:
                                                  preference.quietHoursEnd,
                                              quietHoursTimezone:
                                                  preference.quietHoursTimezone,
                                              quietHoursAllowCritical:
                                                  preference.quietHoursAllowCritical,
                                              digestCadence:
                                                  preference.digestCadence,
                                              digestHour: preference.digestHour,
                                          },
                                pushSubscriptions,
                                audit: auditRows.slice(0, AUDIT_LIMIT),
                                auditTruncated: auditRows.length > AUDIT_LIMIT,
                            }
                        })
                    )
                })
            )
        }

        findById(id: string): ReturnType<UserRepositoryShape['findById']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(user)
                                .where(eq(user.id, id))
                                .limit(1)
                            const row = rows[0]
                            return row === undefined ? null : toUser(row)
                        })
                    )
                })
            )
        }

        findByEmail(
            email: string
        ): ReturnType<UserRepositoryShape['findByEmail']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select()
                                .from(user)
                                .where(
                                    eq(user.email, userRules.normaliseEmail(email))
                                )
                                .limit(1)
                            const row = rows[0]
                            return row === undefined ? null : toUser(row)
                        })
                    )
                })
            )
        }

        emailExists(
            email: string,
            excludingId?: string
        ): ReturnType<UserRepositoryShape['emailExists']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({ id: user.id })
                                .from(user)
                                .where(
                                    eq(user.email, userRules.normaliseEmail(email))
                                )
                                .limit(2)
                            return rows.some((row) => row.id !== excludingId)
                        })
                    )
                })
            )
        }

        list(query: UserListInput): ReturnType<UserRepositoryShape['list']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const result = yield* listBuilder(query.filter)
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
                    )
                })
            )
        }

        count(filter: UserFilter): ReturnType<UserRepositoryShape['count']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({ value: count() })
                                .from(user)
                                .where(
                                    buildFilterCondition(filter, USER_FILTERS)
                                )
                            return rows[0]?.value ?? 0
                        })
                    )
                })
            )
        }

        listSecurity(
            userIds: readonly string[]
        ): ReturnType<UserRepositoryShape['listSecurity']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    if (userIds.length === 0) return []
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .select({
                                    userId: user.id,
                                    twoFactorEnabled: user.twoFactorEnabled,
                                    // `updatedAt` is set on every touch; `createdAt` is the fallback for a
                                    // session that has never been updated (and for older rows).
                                    lastActiveAt: sql<Date | null>`max(coalesce(${session.updatedAt}, ${session.createdAt}))`,
                                })
                                .from(user)
                                .leftJoin(
                                    session,
                                    eq(session.userId, user.id)
                                )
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
                    )
                })
            )
        }

        insert(
            input: NewUser & { email: string }
        ): ReturnType<UserRepositoryShape['insert']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    const row = yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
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
                            return rows[0]
                        })
                    )

                    if (row === undefined) {
                        return yield* new UserRepositoryFailure({
                            cause: new Error(
                                'insert into user returned no row'
                            ),
                        })
                    }
                    return toUser(row)
                })
            )
        }

        update(
            id: string,
            patch: UserPatch
        ): ReturnType<UserRepositoryShape['update']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    const row = yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const rows = yield* db
                                .update(user)
                                .set(userPatchSet(patch))
                                .where(eq(user.id, id))
                                .returning()
                            return rows[0]
                        })
                    )

                    if (row === undefined) {
                        return yield* new UserRepositoryFailure({
                            cause: new Error(
                                `user ${id} disappeared between read and write`
                            ),
                        })
                    }
                    return toUser(row)
                })
            )
        }

        delete(id: string): ReturnType<UserRepositoryShape['delete']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            // Lock the owners first: a concurrent demotion of the OTHER owner waits here, so two deletes
                            // cannot each see "one remains" and both commit (`SEC-081`).
                            const owners = yield* tx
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
                            if (refusal !== null) {
                                return yield* new UserRepositoryFailure({
                                    cause: new Error(refusal),
                                })
                            }

                            yield* tx.delete(user).where(eq(user.id, id))
                        })
                    )
                })
            )
        }

        anonymize(
            id: string,
            pii: {
                readonly name: string
                readonly email: string
                readonly image: string | null
            }
        ): ReturnType<UserRepositoryShape['anonymize']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            const updated = yield* tx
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
                                return yield* new UserRepositoryFailure({
                                    cause: new Error(
                                        `user ${id} no longer exists`
                                    ),
                                })
                            }

                            const sessions = yield* tx
                                .delete(session)
                                .where(eq(session.userId, id))
                                .returning({ id: session.id })
                            const apiKeys = yield* tx
                                .delete(apikey)
                                .where(eq(apikey.referenceId, id))
                                .returning({ id: apikey.id })
                            const passkeys = yield* tx
                                .delete(passkey)
                                .where(eq(passkey.userId, id))
                                .returning({ id: passkey.id })
                            const memberships = yield* tx
                                .delete(organizationMember)
                                .where(eq(organizationMember.userId, id))
                                .returning({ id: organizationMember.id })
                            // Credential material with no evidentiary value: password/OAuth
                            // accounts, TOTP secrets, delivery keys and device endpoints.
                            yield* tx
                                .delete(account)
                                .where(eq(account.userId, id))
                            yield* tx
                                .delete(twoFactor)
                                .where(eq(twoFactor.userId, id))
                            yield* tx
                                .delete(userVapidKeys)
                                .where(eq(userVapidKeys.userId, id))
                            yield* tx
                                .delete(pushSubscription)
                                .where(eq(pushSubscription.userId, id))
                            // Erasure ends every credential too; bump in the same transaction so a
                            // short-lived token minted before erasure cannot verify afterwards.
                            yield* bumpAuthzEpoch(tx)

                            return {
                                sessions: sessions.length,
                                apiKeys: apiKeys.length,
                                passkeys: passkeys.length,
                                memberships: memberships.length,
                            }
                        })
                    )
                })
            )
        }

        setPassword(
            userId: string,
            passwordHash: string
        ): ReturnType<UserRepositoryShape['setPassword']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    yield* storage(database, (db) =>
                        Effect.gen(function* () {
                            const existing = yield* db
                                .select({ id: account.id })
                                .from(account)
                                .where(eq(account.userId, userId))
                                .limit(1)
                            const row = existing[0]
                            if (row === undefined) {
                                yield* db.insert(account).values({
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
                            yield* db
                                .update(account)
                                .set({
                                    password: passwordHash,
                                    updatedAt: new Date(),
                                })
                                .where(eq(account.id, row.id))
                        })
                    )
                })
            )
        }

        applySecurityChange(
            id: string,
            patch: UserPatch
        ): ReturnType<UserRepositoryShape['applySecurityChange']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            // Serialise owner removal on the owner rows themselves: the service's pre-check is the friendly
                            // refusal, this is the atomic one (`SEC-081`).
                            const owners = yield* tx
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
                            if (refusal !== null) {
                                return yield* new UserRepositoryFailure({
                                    cause: new Error(refusal),
                                })
                            }

                            const rows = yield* tx
                                .update(user)
                                .set(userPatchSet(patch))
                                .where(eq(user.id, id))
                                .returning()

                            const row = rows[0]
                            if (row === undefined) {
                                return yield* new UserRepositoryFailure({
                                    cause: new Error(
                                        `user "${id}" was not found`
                                    ),
                                })
                            }

                            // A role change is a grant change and a ban invalidates every credential:
                            // bump the global epoch in the SAME transaction, so no reader can load
                            // the new authority with the old epoch and no short-lived session token
                            // keeps verifying after the ban/demotion. An unban or profile-only edit
                            // invalidates nothing and does not bump.
                            if (
                                patch.role !== undefined ||
                                patch.banned === true
                            ) {
                                yield* bumpAuthzEpoch(tx)
                                // A role change invalidates every session; a ban additionally invalidates every key. An unban
                                // invalidates nothing, so signing back in still works.
                                yield* tx
                                    .delete(session)
                                    .where(eq(session.userId, id))
                                yield* tx
                                    .delete(apikey)
                                    .where(eq(apikey.referenceId, id))
                            }

                            return toUser(row)
                        })
                    )
                })
            )
        }

        listSessions(
            userId: string
        ): ReturnType<UserRepositoryShape['listSessions']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* storage(database, (db) =>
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
                            .orderBy(desc(session.createdAt))
                    )
                })
            )
        }

        revokeSession(
            userId: string,
            sessionId: string
        ): ReturnType<UserRepositoryShape['revokeSession']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            const deleted = yield* tx
                                .delete(session)
                                .where(
                                    and(
                                        eq(session.id, sessionId),
                                        eq(session.userId, userId)
                                    )
                                )
                                .returning({ id: session.id })
                            if (deleted.length === 0) return false
                            // Global epoch bump: every live session token (for every user)
                            // stops verifying within the SessionResolver epoch cache TTL; the
                            // tradeoff is accepted so a revoked session cannot replay its token.
                            yield* bumpAuthzEpoch(tx)
                            return true
                        })
                    )
                })
            )
        }

        revokeCredentials(
            id: string
        ): ReturnType<UserRepositoryShape['revokeCredentials']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            yield* tx
                                .delete(session)
                                .where(eq(session.userId, id))
                            yield* tx
                                .delete(apikey)
                                .where(eq(apikey.referenceId, id))
                            // Global epoch bump (affects every live session token, not just
                            // this account): fail closed on pre-revocation tokens.
                            yield* bumpAuthzEpoch(tx)
                        })
                    )
                })
            )
        }

        setPasswordAndRevokeCredentials(
            userId: string,
            passwordHash: string
        ): ReturnType<UserRepositoryShape['setPasswordAndRevokeCredentials']> {
            return mapUserRepositoryFailure(
                Effect.gen(function* () {
                    const database = yield* DatabasePort
                    return yield* databaseTransaction(database, (tx) =>
                        Effect.gen(function* () {
                            const existing = yield* tx
                                .select({ id: account.id })
                                .from(account)
                                .where(eq(account.userId, userId))
                                .limit(1)
                            const row = existing[0]
                            if (row === undefined) {
                                yield* tx.insert(account).values({
                                    id: randomUUID(),
                                    accountId: userId,
                                    providerId: 'credential',
                                    userId,
                                    password: passwordHash,
                                    createdAt: new Date(),
                                    updatedAt: new Date(),
                                })
                            } else {
                                yield* tx
                                    .update(account)
                                    .set({
                                        password: passwordHash,
                                        updatedAt: new Date(),
                                    })
                                    .where(eq(account.id, row.id))
                            }
                            yield* tx
                                .delete(session)
                                .where(eq(session.userId, userId))
                            yield* tx
                                .delete(apikey)
                                .where(eq(apikey.referenceId, userId))
                            // Password write, credential deletion and epoch bump commit together.
                            yield* bumpAuthzEpoch(tx)
                        })
                    )
                })
            )
        }
    }
}
