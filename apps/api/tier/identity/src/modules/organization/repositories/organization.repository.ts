import { randomUUID } from 'node:crypto'

import { and, count, eq, ne } from 'drizzle-orm'
import { Cause, Context, Effect } from 'effect'

import { isPlatformAdministrator } from '@deployer/auth/authz'
import {
    DEFAULT_ORGANIZATION_ID,
    organization,
    organizationMember,
    session,
    user,
} from '@deployer/schema/global/identity/index'

import {
    DatabasePort,
    StorageFailure,
    databaseTransaction,
    storage,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { OrganizationRepositoryFailure } from '../organization.errors'

import type { OrganizationRole } from '../organization.rules'

/**
 * The slug migration 0119 seeds for the default tenant.
 *
 * The schema exports the stable ID; the slug is not exported yet, so it is kept
 * here next to it rather than read from a row that may not exist at boot.
 */
const DEFAULT_ORGANIZATION_SLUG = 'default'

/** One organization row, without the caller's role. */
export type OrganizationRecord = {
    readonly id: string
    readonly name: string
    readonly slug: string
    readonly logo: string | null
    readonly createdBy: string | null
    readonly isDefault: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** An organization plus what the CALLER may do in it. */
export type OrganizationWithRole = OrganizationRecord & {
    readonly role: OrganizationRole
    readonly memberCount: number
}

export type MembershipRecord = {
    readonly organizationId: string
    readonly userId: string
    readonly role: OrganizationRole
    readonly joinedAt: Date
}

export type MemberRecord = {
    readonly userId: string
    readonly email: string
    readonly name: string
    readonly role: OrganizationRole
    readonly joinedAt: Date
}

export type UserAccount = {
    readonly id: string
    readonly email: string
    readonly name: string
}

export type OrganizationRepositoryShape = {
    readonly findById: (
        id: string
    ) => Effect.Effect<
        OrganizationRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly listForUser: (
        userId: string
    ) => Effect.Effect<
        OrganizationWithRole[],
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly listAll: () => Effect.Effect<
        OrganizationRecord[],
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly memberCount: (
        organizationId: string
    ) => Effect.Effect<number, OrganizationRepositoryFailure, DatabasePort>
    readonly membershipOf: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<
        { readonly role: OrganizationRole } | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly members: (
        organizationId: string
    ) => Effect.Effect<
        MemberRecord[],
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly memberByEmail: (
        organizationId: string,
        email: string
    ) => Effect.Effect<
        { readonly userId: string; readonly role: OrganizationRole } | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly userAccount: (
        userId: string
    ) => Effect.Effect<
        UserAccount | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /** Insert the organization AND its first owner in one transaction. Null on a unique collision. */
    readonly createWithOwner: (input: {
        readonly name: string
        readonly slug: string
        readonly logo: string | null
        readonly createdBy: string
    }) => Effect.Effect<
        OrganizationRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly update: (
        id: string,
        patch: {
            readonly name?: string
            readonly slug?: string
            readonly logo?: string | null
        }
    ) => Effect.Effect<
        OrganizationRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly delete: (
        id: string
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    readonly addMember: (input: {
        readonly organizationId: string
        readonly userId: string
        readonly role: OrganizationRole
    }) => Effect.Effect<
        MembershipRecord,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly setMemberRole: (
        organizationId: string,
        userId: string,
        role: OrganizationRole
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    readonly removeMember: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    readonly countOwners: (
        organizationId: string
    ) => Effect.Effect<number, OrganizationRepositoryFailure, DatabasePort>
    readonly transferOwnership: (
        organizationId: string,
        fromUserId: string,
        toUserId: string
    ) => Effect.Effect<
        'transferred' | 'target_missing' | 'already_owner',
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /** Writes the caller's CURRENT session, never an id from the request body. */
    readonly setSessionOrganization: (
        sessionId: string,
        organizationId: string
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    /** The active tenant recorded on one session; null when it never switched. */
    readonly activeOrganizationForSession: (
        sessionId: string
    ) => Effect.Effect<
        string | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /** Idempotent: creates the default organization and this user's membership if absent. */
    readonly ensureDefaultMembership: (
        userId: string,
        platformAdministrator: boolean
    ) => Effect.Effect<void, OrganizationRepositoryFailure, DatabasePort>
}

function toRepositoryFailure(
    cause: unknown
): OrganizationRepositoryFailure {
    return cause instanceof OrganizationRepositoryFailure
        ? cause
        : new OrganizationRepositoryFailure({
              cause: cause instanceof StorageFailure ? cause.cause : cause,
          })
}

/** One Effect query boundary; driver errors become the typed failure. */
function attempt<A, E, R>(
    database: DatabaseShape,
    operation: (db: DatabaseShape['db']) => Effect.Effect<A, E, R>
): Effect.Effect<A, OrganizationRepositoryFailure, R> {
    return storage(database, operation).pipe(
        Effect.mapError(toRepositoryFailure)
    )
}

const MAX_CAUSE_HOPS = 10

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

/** Postgres `23505` / SQLite unique-constraint: the one class `insert` maps to a conflict. */
function isUniqueViolation(cause: unknown): boolean {
    const seen = new Set<object>()
    const queue: Array<{ readonly value: unknown; readonly hops: number }> = [
        { value: cause, hops: 0 },
    ]

    for (let head = 0; head < queue.length; head++) {
        const entry = queue[head]
        if (entry === undefined) continue
        const { value, hops } = entry
        if (!isRecord(value) || seen.has(value)) continue
        seen.add(value)

        const code = value.code
        const message = value.message
        if (
            code === '23505' ||
            code === 'SQLITE_CONSTRAINT_UNIQUE' ||
            (typeof message === 'string' &&
                message.includes('UNIQUE constraint failed'))
        ) {
            return true
        }
        if (hops >= MAX_CAUSE_HOPS) continue

        const enqueue = (next: unknown) => {
            if (isRecord(next)) queue.push({ value: next, hops: hops + 1 })
        }

        if (Cause.isCause(value)) {
            for (const reason of value.reasons) {
                if (Cause.isFailReason(reason)) enqueue(reason.error)
                else if (Cause.isDieReason(reason)) enqueue(reason.defect)
            }
            continue
        }

        if ('cause' in value) enqueue(value.cause)
        if ('reason' in value) enqueue(value.reason)
    }

    return false
}

function toRecord(row: typeof organization.$inferSelect): OrganizationRecord {
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        logo: row.logo,
        createdBy: row.createdBy,
        isDefault: row.isDefault,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/** Create the default organization if it is not there. Shared by boot and the lazy path. */
export function ensureDefaultOrganization(
    database: DatabaseShape
): Effect.Effect<string, StorageFailure> {
    return storage(database, (db) =>
        db
            .insert(organization)
            .values({
                id: DEFAULT_ORGANIZATION_ID,
                name: 'Default',
                slug: DEFAULT_ORGANIZATION_SLUG,
                createdBy: null,
                isDefault: true,
            })
            .onConflictDoNothing({ target: organization.id })
    ).pipe(Effect.as(DEFAULT_ORGANIZATION_ID))
}

/**
 * Give every existing account a membership of the default organization.
 *
 * `superAdmin`/`admin` become `owner`; everyone else becomes `member`. The upsert
 * never DEMOTES: a row that already exists keeps the role an operator chose.
 */
export function ensureDefaultMemberships(
    database: DatabaseShape,
    organizationId: string
): Effect.Effect<number, StorageFailure> {
    return databaseTransaction(database, (tx) =>
        Effect.gen(function* () {
            const accounts = yield* tx
                .select({ id: user.id, role: user.role })
                .from(user)
            if (accounts.length === 0) return 0

            const inserted = yield* tx
                .insert(organizationMember)
                .values(
                    accounts.map((account) => ({
                        id: randomUUID(),
                        organizationId,
                        userId: account.id,
                        role: isPlatformAdministrator(account.role)
                            ? ('owner' as const)
                            : ('member' as const),
                    }))
                )
                .onConflictDoNothing()
                .returning({ id: organizationMember.id })

            // Promote administrators that were already members under an older mapping.
            const administrators = accounts
                .filter((account) => isPlatformAdministrator(account.role))
                .map((account) => account.id)
            for (const userId of administrators) {
                yield* tx
                    .update(organizationMember)
                    .set({ role: 'owner', updatedAt: new Date() })
                    .where(
                        and(
                            eq(
                                organizationMember.organizationId,
                                organizationId
                            ),
                            eq(organizationMember.userId, userId),
                            ne(organizationMember.role, 'owner')
                        )
                    )
            }

            return inserted.length
        })
    )
}

export class OrganizationRepository extends Context.Service<
    OrganizationRepository,
    OrganizationRepositoryShape
>()('identity/OrganizationRepository') {
    static readonly live = class OrganizationRepositoryImpl implements OrganizationRepositoryShape {
        findById(
            id: string
        ): ReturnType<OrganizationRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(organization)
                            .where(eq(organization.id, id))
                            .limit(1)
                        const row = rows[0]
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        listForUser(
            userId: string
        ): ReturnType<OrganizationRepositoryShape['listForUser']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                organization,
                                role: organizationMember.role,
                            })
                            .from(organizationMember)
                            .innerJoin(
                                organization,
                                eq(
                                    organization.id,
                                    organizationMember.organizationId
                                )
                            )
                            .where(eq(organizationMember.userId, userId))
                        const counts = yield* db
                            .select({
                                organizationId: organizationMember.organizationId,
                                total: count(),
                            })
                            .from(organizationMember)
                            .groupBy(organizationMember.organizationId)
                        const totalById = new Map(
                            counts.map((entry) => [
                                entry.organizationId,
                                entry.total,
                            ])
                        )
                        return rows.map((row) => ({
                            ...toRecord(row.organization),
                            role: row.role as OrganizationRole,
                            memberCount:
                                totalById.get(row.organization.id) ?? 0,
                        }))
                    })
                )
            })
        }

        listAll(): ReturnType<OrganizationRepositoryShape['listAll']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(organization)
                ).pipe(Effect.map((rows) => rows.map(toRecord)))
            })
        }

        memberCount(
            organizationId: string
        ): ReturnType<OrganizationRepositoryShape['memberCount']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ total: count() })
                            .from(organizationMember)
                            .where(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                )
                            )
                        return rows[0]?.total ?? 0
                    })
                )
            })
        }

        membershipOf(
            organizationId: string,
            userId: string
        ): ReturnType<OrganizationRepositoryShape['membershipOf']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ role: organizationMember.role })
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, userId)
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined
                            ? null
                            : { role: row.role as OrganizationRole }
                    })
                )
            })
        }

        members(
            organizationId: string
        ): ReturnType<OrganizationRepositoryShape['members']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                userId: organizationMember.userId,
                                role: organizationMember.role,
                                joinedAt: organizationMember.joinedAt,
                                email: user.email,
                                name: user.name,
                            })
                            .from(organizationMember)
                            .innerJoin(
                                user,
                                eq(user.id, organizationMember.userId)
                            )
                            .where(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                )
                            )
                        return rows.map((row) => ({
                            ...row,
                            role: row.role as OrganizationRole,
                        }))
                    })
                )
            })
        }

        memberByEmail(
            organizationId: string,
            email: string
        ): ReturnType<OrganizationRepositoryShape['memberByEmail']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                userId: organizationMember.userId,
                                role: organizationMember.role,
                            })
                            .from(organizationMember)
                            .innerJoin(
                                user,
                                eq(user.id, organizationMember.userId)
                            )
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(user.email, email)
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined
                            ? null
                            : {
                                  userId: row.userId,
                                  role: row.role as OrganizationRole,
                              }
                    })
                )
            })
        }

        userAccount(
            userId: string
        ): ReturnType<OrganizationRepositoryShape['userAccount']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: user.id,
                                email: user.email,
                                name: user.name,
                            })
                            .from(user)
                            .where(eq(user.id, userId))
                            .limit(1)
                        return rows[0] ?? null
                    })
                )
            })
        }

        createWithOwner(
            input: Parameters<OrganizationRepositoryShape['createWithOwner']>[0]
        ): ReturnType<OrganizationRepositoryShape['createWithOwner']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const rows = yield* tx
                            .insert(organization)
                            .values({
                                id: randomUUID(),
                                name: input.name,
                                slug: input.slug,
                                logo: input.logo,
                                createdBy: input.createdBy,
                                isDefault: false,
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined)
                            return yield* Effect.fail(
                                new Error(
                                    'insert into organization returned no row'
                                )
                            )
                        yield* tx.insert(organizationMember).values({
                            id: randomUUID(),
                            organizationId: row.id,
                            userId: input.createdBy,
                            role: 'owner',
                        })
                        return toRecord(row)
                    })
                ).pipe(
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            if (isUniqueViolation(cause)) return null
                            return yield* Effect.fail(
                                toRepositoryFailure(cause)
                            )
                        })
                    )
                )
            })
        }

        update(
            id: string,
            patch: Parameters<OrganizationRepositoryShape['update']>[1]
        ): ReturnType<OrganizationRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const values: {
                    name?: string
                    slug?: string
                    logo?: string | null
                    updatedAt: Date
                } = { updatedAt: new Date() }
                if (patch.name !== undefined) values.name = patch.name
                if (patch.slug !== undefined) values.slug = patch.slug
                if (patch.logo !== undefined) values.logo = patch.logo

                const rows = yield* storage(database, (db) =>
                    db
                        .update(organization)
                        .set(values)
                        .where(eq(organization.id, id))
                        .returning()
                ).pipe(
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            if (isUniqueViolation(cause)) return null
                            return yield* Effect.fail(
                                toRepositoryFailure(cause)
                            )
                        })
                    )
                )
                if (rows === null) return null
                const row = rows[0]
                return row === undefined ? null : toRecord(row)
            })
        }

        delete(id: string): ReturnType<OrganizationRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(organization)
                            .where(eq(organization.id, id))
                            .returning({ id: organization.id })
                        return rows.length > 0
                    })
                )
            })
        }

        addMember(
            input: Parameters<OrganizationRepositoryShape['addMember']>[0]
        ): ReturnType<OrganizationRepositoryShape['addMember']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const inserted = yield* db
                            .insert(organizationMember)
                            .values({
                                id: randomUUID(),
                                organizationId: input.organizationId,
                                userId: input.userId,
                                role: input.role,
                            })
                            .onConflictDoNothing()
                            .returning()
                        const row = inserted[0]
                        if (row !== undefined) {
                            return {
                                organizationId: row.organizationId,
                                userId: row.userId,
                                role: row.role as OrganizationRole,
                                joinedAt: row.joinedAt,
                            }
                        }
                        const existing = yield* db
                            .select()
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        input.organizationId
                                    ),
                                    eq(organizationMember.userId, input.userId)
                                )
                            )
                            .limit(1)
                        const found = existing[0]
                        if (found === undefined)
                            return yield* Effect.fail(
                                new Error(
                                    'membership insert conflicted but no row exists'
                                )
                            )
                        return {
                            organizationId: found.organizationId,
                            userId: found.userId,
                            role: found.role as OrganizationRole,
                            joinedAt: found.joinedAt,
                        }
                    })
                )
            })
        }

        setMemberRole(
            organizationId: string,
            userId: string,
            role: OrganizationRole
        ): ReturnType<OrganizationRepositoryShape['setMemberRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(organizationMember)
                            .set({ role, updatedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, userId)
                                )
                            )
                            .returning({ id: organizationMember.id })
                        return rows.length > 0
                    })
                )
            })
        }

        removeMember(
            organizationId: string,
            userId: string
        ): ReturnType<OrganizationRepositoryShape['removeMember']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, userId)
                                )
                            )
                            .returning({ id: organizationMember.id })
                        return rows.length > 0
                    })
                )
            })
        }

        countOwners(
            organizationId: string
        ): ReturnType<OrganizationRepositoryShape['countOwners']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ total: count() })
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.role, 'owner')
                                )
                            )
                        return rows[0]?.total ?? 0
                    })
                )
            })
        }

        transferOwnership(
            organizationId: string,
            fromUserId: string,
            toUserId: string
        ): ReturnType<OrganizationRepositoryShape['transferOwnership']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const targets = yield* tx
                            .select({ role: organizationMember.role })
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, toUserId)
                                )
                            )
                            .limit(1)
                        const target = targets[0]
                        if (target === undefined)
                            return 'target_missing' as const
                        if (target.role === 'owner')
                            return 'already_owner' as const

                        yield* tx
                            .update(organizationMember)
                            .set({ role: 'admin', updatedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, fromUserId)
                                )
                            )
                        yield* tx
                            .update(organizationMember)
                            .set({ role: 'owner', updatedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        organizationId
                                    ),
                                    eq(organizationMember.userId, toUserId)
                                )
                            )
                        return 'transferred' as const
                    })
                ).pipe(Effect.mapError(toRepositoryFailure))
            })
        }

        setSessionOrganization(
            sessionId: string,
            organizationId: string
        ): ReturnType<OrganizationRepositoryShape['setSessionOrganization']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(session)
                            .set({
                                activeOrganizationId: organizationId,
                                updatedAt: new Date(),
                            })
                            .where(eq(session.id, sessionId))
                            .returning({ id: session.id })
                        return rows.length > 0
                    })
                )
            })
        }

        activeOrganizationForSession(
            sessionId: string
        ): ReturnType<
            OrganizationRepositoryShape['activeOrganizationForSession']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                activeOrganizationId:
                                    session.activeOrganizationId,
                            })
                            .from(session)
                            .where(eq(session.id, sessionId))
                            .limit(1)
                        return rows[0]?.activeOrganizationId ?? null
                    })
                )
            })
        }

        ensureDefaultMembership(
            userId: string,
            platformAdministrator: boolean
        ): ReturnType<OrganizationRepositoryShape['ensureDefaultMembership']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        yield* tx
                            .insert(organization)
                            .values({
                                id: DEFAULT_ORGANIZATION_ID,
                                name: 'Default',
                                slug: DEFAULT_ORGANIZATION_SLUG,
                                createdBy: null,
                                isDefault: true,
                            })
                            .onConflictDoNothing({
                                target: organization.id,
                            })
                        yield* tx
                            .insert(organizationMember)
                            .values({
                                id: randomUUID(),
                                organizationId: DEFAULT_ORGANIZATION_ID,
                                userId,
                                role: platformAdministrator
                                    ? 'owner'
                                    : 'member',
                            })
                            .onConflictDoNothing()
                        if (platformAdministrator) {
                            yield* tx
                                .update(organizationMember)
                                .set({ role: 'owner', updatedAt: new Date() })
                                .where(
                                    and(
                                        eq(
                                            organizationMember.organizationId,
                                            DEFAULT_ORGANIZATION_ID
                                        ),
                                        eq(organizationMember.userId, userId),
                                        ne(organizationMember.role, 'owner')
                                    )
                                )
                        }
                    })
                ).pipe(Effect.mapError(toRepositoryFailure))
            })
        }
    }
}
