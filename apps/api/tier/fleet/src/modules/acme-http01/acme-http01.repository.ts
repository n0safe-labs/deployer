/**
 * Drizzle persistence for ACME HTTP-01 accounts, orders, challenge tokens and
 * append-only audit attempts.
 *
 * The repository is internal to the solver: rows carry the unsealed account key
 * and certificate key so the service can sign/finalize, while every public view
 * is produced by the service (and never includes those fields). The encrypted
 * columns are declared with the schema `encryptedText` codec.
 */
import { and, desc, eq, gt, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    AcmeHttp01AttemptView,
    AcmeHttp01OrderView,
} from '@deployer/fleet-contracts/modules/acme-http01/schemas'
import {
    acmeHttp01Accounts,
    acmeHttp01Challenges,
    acmeHttp01OrderAttempts,
    acmeHttp01Orders,
    type AcmeHttp01AccountRow,
    type AcmeHttp01AccountScope,
    type AcmeHttp01AccountStatus,
    type AcmeHttp01AttemptKind,
    type AcmeHttp01AuthorizationRecord,
    type AcmeHttp01ChallengeRow,
    type AcmeHttp01ChallengeStatus,
    type AcmeHttp01OrderAttemptRow,
    type AcmeHttp01OrderCheckpoint,
    type AcmeHttp01OrderRow,
    type AcmeHttp01OrderStatus,
    type AcmeHttp01OwnerKind,
} from '@deployer/schema/global/fleet/acme-http01'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

export type AcmeHttp01AccountRecord = {
    readonly id: string
    readonly scope: AcmeHttp01AccountScope
    readonly organizationId: string | null
    readonly scopeKey: string
    readonly directoryUrl: string
    readonly accountUrl: string | null
    readonly contactEmail: string
    readonly accountKeyPem: string
    readonly jwkThumbprint: string
    readonly status: AcmeHttp01AccountStatus
    readonly lastUsedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type AcmeHttp01OrderRecord = {
    readonly id: string
    readonly organizationId: string
    readonly ownerKind: AcmeHttp01OwnerKind | null
    readonly ownerId: string | null
    readonly idempotencyKey: string
    readonly requestFingerprint: string
    readonly hostname: string
    readonly domains: readonly string[]
    readonly accountId: string
    readonly orderUrl: string | null
    readonly authzUrl: string | null
    readonly challengeUrl: string | null
    readonly finalizeUrl: string | null
    readonly certificateUrl: string | null
    readonly authorizations: readonly AcmeHttp01AuthorizationRecord[]
    readonly status: AcmeHttp01OrderStatus
    readonly checkpoint: AcmeHttp01OrderCheckpoint
    readonly attemptCount: number
    readonly retryAfter: Date | null
    readonly backoffUntil: Date | null
    readonly expiresAt: Date | null
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalDetail: string | null
    readonly error: string | null
    readonly certificateSubject: string | null
    readonly certificateIssuer: string | null
    readonly certificateSerial: string | null
    readonly certificateFingerprintSha256: string | null
    readonly certificateNotBefore: Date | null
    readonly certificateNotAfter: Date | null
    readonly certificateSans: readonly string[]
    readonly certificatePem: string | null
    readonly certificatePrivateKeyPem: string | null
    readonly certificateIssuedAt: Date | null
    readonly runMetadata: Readonly<Record<string, unknown>>
    readonly startedAt: Date
    readonly completedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type AcmeHttp01ChallengeRecord = {
    readonly id: string
    readonly organizationId: string
    readonly orderId: string
    readonly domain: string
    readonly token: string
    readonly keyAuthorization: string
    readonly accountThumbprint: string
    readonly status: AcmeHttp01ChallengeStatus
    readonly expiresAt: Date
    readonly consumedAt: Date | null
    readonly revokedAt: Date | null
    readonly createdAt: Date
}

export type AcmeHttp01AttemptRecord = {
    readonly id: string
    readonly orderId: string
    readonly organizationId: string
    readonly attemptNumber: number
    readonly kind: AcmeHttp01AttemptKind
    readonly step: string
    readonly orderStatus: AcmeHttp01OrderStatus | null
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalDetail: string | null
    readonly error: string | null
    readonly metadata: Readonly<Record<string, unknown>>
    readonly actorId: string | null
    readonly occurredAt: Date
}

export type AcmeHttp01OrderPatch = Partial<{
    status: AcmeHttp01OrderStatus
    checkpoint: AcmeHttp01OrderCheckpoint
    attemptCount: number
    orderUrl: string | null
    authzUrl: string | null
    challengeUrl: string | null
    finalizeUrl: string | null
    certificateUrl: string | null
    authorizations: readonly AcmeHttp01AuthorizationRecord[]
    retryAfter: Date | null
    backoffUntil: Date | null
    expiresAt: Date | null
    refusalCode: string | null
    refusalDependency: string | null
    refusalDetail: string | null
    error: string | null
    certificateSubject: string | null
    certificateIssuer: string | null
    certificateSerial: string | null
    certificateFingerprintSha256: string | null
    certificateNotBefore: Date | null
    certificateNotAfter: Date | null
    certificateSans: readonly string[]
    certificatePem: string | null
    certificatePrivateKeyPem: string | null
    certificateIssuedAt: Date | null
    runMetadata: Record<string, unknown>
    completedAt: Date | null
    updatedAt: Date
}>

export type AcmeHttp01CreateOrderInput = {
    readonly organizationId: string
    readonly ownerKind: AcmeHttp01OwnerKind | null
    readonly ownerId: string | null
    readonly idempotencyKey: string
    readonly requestFingerprint: string
    readonly hostname: string
    readonly domains: readonly string[]
    readonly accountId: string
    readonly now: Date
}

export type AcmeHttp01CreateChallengeInput = {
    readonly organizationId: string
    readonly orderId: string
    readonly domain: string
    readonly token: string
    readonly keyAuthorization: string
    readonly accountThumbprint: string
    readonly expiresAt: Date
    readonly now: Date
}

export type AcmeHttp01RecordAttemptInput = {
    readonly orderId: string
    readonly organizationId: string
    readonly attemptNumber: number
    readonly kind: AcmeHttp01AttemptKind
    readonly step: string
    readonly orderStatus: AcmeHttp01OrderStatus | null
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalDetail: string | null
    readonly error: string | null
    readonly metadata: Record<string, unknown>
    readonly actorId: string | null
    readonly occurredAt: Date
}

export type AcmeHttp01RepositoryShape = {
    readonly findAccount: (input: {
        readonly organizationId: string
        readonly directoryUrl: string
    }) => Effect.Effect<
        AcmeHttp01AccountRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findAccountById: (
        id: string
    ) => Effect.Effect<
        AcmeHttp01AccountRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly createAccount: (input: {
        readonly scope: AcmeHttp01AccountScope
        readonly organizationId: string | null
        readonly scopeKey: string
        readonly directoryUrl: string
        readonly contactEmail: string
        readonly accountKeyPem: string
        readonly jwkThumbprint: string
        readonly status: AcmeHttp01AccountStatus
        readonly now: Date
    }) => Effect.Effect<
        AcmeHttp01AccountRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly updateAccount: (
        id: string,
        input: {
            readonly accountUrl?: string | null
            readonly lastUsedAt?: Date | null
            readonly status?: AcmeHttp01AccountStatus
            readonly updatedAt: Date
        }
    ) => Effect.Effect<
        AcmeHttp01AccountRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findOrderById: (input: {
        readonly organizationId: string
        readonly id: string
    }) => Effect.Effect<
        AcmeHttp01OrderRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findOrderByIdempotency: (input: {
        readonly organizationId: string
        readonly idempotencyKey: string
    }) => Effect.Effect<
        AcmeHttp01OrderRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findActiveOrderByHostname: (input: {
        readonly organizationId: string
        readonly hostname: string
    }) => Effect.Effect<
        AcmeHttp01OrderRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly createOrder: (
        input: AcmeHttp01CreateOrderInput
    ) => Effect.Effect<
        AcmeHttp01OrderRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly updateOrder: (input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: AcmeHttp01OrderPatch
    }) => Effect.Effect<
        AcmeHttp01OrderRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listOrders: (input: {
        readonly organizationId: string
        readonly status?: AcmeHttp01OrderStatus
        readonly ownerKind?: AcmeHttp01OwnerKind
        readonly ownerId?: string
        readonly hostname?: string
        readonly limit?: number
    }) => Effect.Effect<AcmeHttp01OrderRecord[], StorageFailure, DatabasePort>
    readonly recordAttempt: (
        input: AcmeHttp01RecordAttemptInput
    ) => Effect.Effect<AcmeHttp01AttemptRecord, StorageFailure, DatabasePort>
    readonly listAttempts: (input: {
        readonly organizationId: string
        readonly orderId: string
        readonly limit?: number
    }) => Effect.Effect<AcmeHttp01AttemptRecord[], StorageFailure, DatabasePort>
    readonly createChallenge: (
        input: AcmeHttp01CreateChallengeInput
    ) => Effect.Effect<
        AcmeHttp01ChallengeRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findChallengesByOrder: (input: {
        readonly orderId: string
    }) => Effect.Effect<
        AcmeHttp01ChallengeRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findActiveChallengeForHandler: (input: {
        readonly token: string
        readonly domain: string
        readonly now: Date
    }) => Effect.Effect<
        AcmeHttp01ChallengeRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly consumeChallengesForOrder: (input: {
        readonly orderId: string
        readonly now: Date
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly revokeChallengesForOrder: (input: {
        readonly orderId: string
        readonly now: Date
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
}

function toAccountRecord(row: AcmeHttp01AccountRow): AcmeHttp01AccountRecord {
    return {
        id: row.id,
        scope: row.scope,
        organizationId: row.organizationId,
        scopeKey: row.scopeKey,
        directoryUrl: row.directoryUrl,
        accountUrl: row.accountUrl,
        contactEmail: row.contactEmail,
        accountKeyPem: row.accountKeySealed,
        jwkThumbprint: row.jwkThumbprint,
        status: row.status,
        lastUsedAt: row.lastUsedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toOrderRecord(row: AcmeHttp01OrderRow): AcmeHttp01OrderRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        ownerKind: row.ownerKind,
        ownerId: row.ownerId,
        idempotencyKey: row.idempotencyKey,
        requestFingerprint: row.requestFingerprint,
        hostname: row.hostname,
        domains: [...row.domains],
        accountId: row.accountId,
        orderUrl: row.orderUrl,
        authzUrl: row.authzUrl,
        challengeUrl: row.challengeUrl,
        finalizeUrl: row.finalizeUrl,
        certificateUrl: row.certificateUrl,
        authorizations: [...row.authorizations],
        status: row.status,
        checkpoint: row.checkpoint,
        attemptCount: row.attemptCount,
        retryAfter: row.retryAfter,
        backoffUntil: row.backoffUntil,
        expiresAt: row.expiresAt,
        refusalCode: row.refusalCode,
        refusalDependency: row.refusalDependency,
        refusalDetail: row.refusalDetail,
        error: row.error,
        certificateSubject: row.certificateSubject,
        certificateIssuer: row.certificateIssuer,
        certificateSerial: row.certificateSerial,
        certificateFingerprintSha256: row.certificateFingerprintSha256,
        certificateNotBefore: row.certificateNotBefore,
        certificateNotAfter: row.certificateNotAfter,
        certificateSans: [...row.certificateSans],
        certificatePem: row.certificatePem,
        certificatePrivateKeyPem: row.certificatePrivateKeySealed,
        certificateIssuedAt: row.certificateIssuedAt,
        runMetadata: { ...row.runMetadata },
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toChallengeRecord(
    row: AcmeHttp01ChallengeRow
): AcmeHttp01ChallengeRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        orderId: row.orderId,
        domain: row.domain,
        token: row.token,
        keyAuthorization: row.keyAuthorization,
        accountThumbprint: row.accountThumbprint,
        status: row.status,
        expiresAt: row.expiresAt,
        consumedAt: row.consumedAt,
        revokedAt: row.revokedAt,
        createdAt: row.createdAt,
    }
}

function toAttemptRecord(
    row: AcmeHttp01OrderAttemptRow
): AcmeHttp01AttemptRecord {
    return {
        id: row.id,
        orderId: row.orderId,
        organizationId: row.organizationId,
        attemptNumber: row.attemptNumber,
        kind: row.kind,
        step: row.step,
        orderStatus: row.orderStatus,
        refusalCode: row.refusalCode,
        refusalDependency: row.refusalDependency,
        refusalDetail: row.refusalDetail,
        error: row.error,
        metadata: { ...row.metadata },
        actorId: row.actorId,
        occurredAt: row.occurredAt,
    }
}

function orderPatchValues(
    patch: AcmeHttp01OrderPatch
): Record<string, unknown> {
    const values: Record<string, unknown> = {}
    if (patch.status !== undefined) values.status = patch.status
    if (patch.checkpoint !== undefined) values.checkpoint = patch.checkpoint
    if (patch.attemptCount !== undefined)
        values.attemptCount = patch.attemptCount
    if (patch.orderUrl !== undefined) values.orderUrl = patch.orderUrl
    if (patch.authzUrl !== undefined) values.authzUrl = patch.authzUrl
    if (patch.challengeUrl !== undefined)
        values.challengeUrl = patch.challengeUrl
    if (patch.finalizeUrl !== undefined) values.finalizeUrl = patch.finalizeUrl
    if (patch.certificateUrl !== undefined)
        values.certificateUrl = patch.certificateUrl
    if (patch.authorizations !== undefined)
        values.authorizations = [...patch.authorizations]
    if (patch.retryAfter !== undefined) values.retryAfter = patch.retryAfter
    if (patch.backoffUntil !== undefined)
        values.backoffUntil = patch.backoffUntil
    if (patch.expiresAt !== undefined) values.expiresAt = patch.expiresAt
    if (patch.refusalCode !== undefined) values.refusalCode = patch.refusalCode
    if (patch.refusalDependency !== undefined)
        values.refusalDependency = patch.refusalDependency
    if (patch.refusalDetail !== undefined)
        values.refusalDetail = patch.refusalDetail
    if (patch.error !== undefined) values.error = patch.error
    if (patch.certificateSubject !== undefined)
        values.certificateSubject = patch.certificateSubject
    if (patch.certificateIssuer !== undefined)
        values.certificateIssuer = patch.certificateIssuer
    if (patch.certificateSerial !== undefined)
        values.certificateSerial = patch.certificateSerial
    if (patch.certificateFingerprintSha256 !== undefined)
        values.certificateFingerprintSha256 = patch.certificateFingerprintSha256
    if (patch.certificateNotBefore !== undefined)
        values.certificateNotBefore = patch.certificateNotBefore
    if (patch.certificateNotAfter !== undefined)
        values.certificateNotAfter = patch.certificateNotAfter
    if (patch.certificateSans !== undefined)
        values.certificateSans = [...patch.certificateSans]
    if (patch.certificatePem !== undefined)
        values.certificatePem = patch.certificatePem
    if (patch.certificatePrivateKeyPem !== undefined)
        values.certificatePrivateKeySealed = patch.certificatePrivateKeyPem
    if (patch.certificateIssuedAt !== undefined)
        values.certificateIssuedAt = patch.certificateIssuedAt
    if (patch.runMetadata !== undefined) values.runMetadata = patch.runMetadata
    if (patch.completedAt !== undefined) values.completedAt = patch.completedAt
    values.updatedAt = patch.updatedAt
    return values
}

export function toAcmeHttp01OrderView(
    record: AcmeHttp01OrderRecord
): AcmeHttp01OrderView {
    return {
        id: record.id,
        ownerKind: record.ownerKind,
        ownerId: record.ownerId,
        idempotencyKey: record.idempotencyKey,
        hostname: record.hostname,
        domains: [...record.domains],
        accountId: record.accountId,
        orderUrl: record.orderUrl,
        authzUrl: record.authzUrl,
        challengeUrl: record.challengeUrl,
        finalizeUrl: record.finalizeUrl,
        certificateUrl: record.certificateUrl,
        status: record.status,
        checkpoint: record.checkpoint,
        attemptCount: record.attemptCount,
        retryAfter: record.retryAfter?.toISOString() ?? null,
        backoffUntil: record.backoffUntil?.toISOString() ?? null,
        expiresAt: record.expiresAt?.toISOString() ?? null,
        refusalCode: record.refusalCode,
        refusalDependency: record.refusalDependency,
        refusalDetail: record.refusalDetail,
        error: record.error,
        certificateSubject: record.certificateSubject,
        certificateIssuer: record.certificateIssuer,
        certificateSerial: record.certificateSerial,
        certificateFingerprintSha256: record.certificateFingerprintSha256,
        certificateNotBefore:
            record.certificateNotBefore?.toISOString() ?? null,
        certificateNotAfter: record.certificateNotAfter?.toISOString() ?? null,
        certificateSans: [...record.certificateSans],
        certificatePem: record.certificatePem,
        certificateIssuedAt: record.certificateIssuedAt?.toISOString() ?? null,
        runMetadata: { ...record.runMetadata },
        startedAt: record.startedAt.toISOString(),
        completedAt: record.completedAt?.toISOString() ?? null,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

export function toAcmeHttp01AttemptView(
    record: AcmeHttp01AttemptRecord
): AcmeHttp01AttemptView {
    return {
        id: record.id,
        orderId: record.orderId,
        attemptNumber: record.attemptNumber,
        kind: record.kind,
        step: record.step,
        orderStatus: record.orderStatus,
        refusalCode: record.refusalCode,
        refusalDependency: record.refusalDependency,
        refusalDetail: record.refusalDetail,
        error: record.error,
        metadata: { ...record.metadata },
        actorId: record.actorId,
        occurredAt: record.occurredAt.toISOString(),
    }
}

export class AcmeHttp01Repository extends Context.Service<
    AcmeHttp01Repository,
    AcmeHttp01RepositoryShape
>()('fleet/AcmeHttp01Repository') {
    static readonly live = class AcmeHttp01RepositoryImpl implements AcmeHttp01RepositoryShape {
        findAccount(input: {
            readonly organizationId: string
            readonly directoryUrl: string
        }): ReturnType<AcmeHttp01RepositoryShape['findAccount']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Accounts)
                        .where(
                            and(
                                eq(acmeHttp01Accounts.scope, 'organization'),
                                eq(
                                    acmeHttp01Accounts.organizationId,
                                    input.organizationId
                                ),
                                eq(
                                    acmeHttp01Accounts.directoryUrl,
                                    input.directoryUrl
                                )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toAccountRecord(row)
            })
        }

        findAccountById(
            id: string
        ): ReturnType<AcmeHttp01RepositoryShape['findAccountById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Accounts)
                        .where(eq(acmeHttp01Accounts.id, id))
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toAccountRecord(row)
            })
        }

        createAccount(input: {
            readonly scope: AcmeHttp01AccountScope
            readonly organizationId: string | null
            readonly scopeKey: string
            readonly directoryUrl: string
            readonly contactEmail: string
            readonly accountKeyPem: string
            readonly jwkThumbprint: string
            readonly status: AcmeHttp01AccountStatus
            readonly now: Date
        }): ReturnType<AcmeHttp01RepositoryShape['createAccount']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(acmeHttp01Accounts)
                        .values({
                            scope: input.scope,
                            organizationId: input.organizationId,
                            scopeKey: input.scopeKey,
                            directoryUrl: input.directoryUrl,
                            accountUrl: null,
                            contactEmail: input.contactEmail,
                            accountKeySealed: input.accountKeyPem,
                            jwkThumbprint: input.jwkThumbprint,
                            status: input.status,
                            createdAt: input.now,
                            updatedAt: input.now,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toAccountRecord(row)
            })
        }

        updateAccount(
            id: string,
            input: {
                readonly accountUrl?: string | null
                readonly lastUsedAt?: Date | null
                readonly status?: AcmeHttp01AccountStatus
                readonly updatedAt: Date
            }
        ): ReturnType<AcmeHttp01RepositoryShape['updateAccount']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const values: Record<string, unknown> = {
                    updatedAt: input.updatedAt,
                }
                if (input.accountUrl !== undefined)
                    values.accountUrl = input.accountUrl
                if (input.lastUsedAt !== undefined)
                    values.lastUsedAt = input.lastUsedAt
                if (input.status !== undefined) values.status = input.status
                const rows = yield* storage(database, (db) =>
                    db
                        .update(acmeHttp01Accounts)
                        .set(values)
                        .where(eq(acmeHttp01Accounts.id, id))
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toAccountRecord(row)
            })
        }

        findOrderById(input: {
            readonly organizationId: string
            readonly id: string
        }): ReturnType<AcmeHttp01RepositoryShape['findOrderById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Orders)
                        .where(
                            and(
                                eq(
                                    acmeHttp01Orders.organizationId,
                                    input.organizationId
                                ),
                                eq(acmeHttp01Orders.id, input.id)
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toOrderRecord(row)
            })
        }

        findOrderByIdempotency(input: {
            readonly organizationId: string
            readonly idempotencyKey: string
        }): ReturnType<AcmeHttp01RepositoryShape['findOrderByIdempotency']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Orders)
                        .where(
                            and(
                                eq(
                                    acmeHttp01Orders.organizationId,
                                    input.organizationId
                                ),
                                eq(
                                    acmeHttp01Orders.idempotencyKey,
                                    input.idempotencyKey
                                )
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toOrderRecord(row)
            })
        }

        findActiveOrderByHostname(input: {
            readonly organizationId: string
            readonly hostname: string
        }): ReturnType<AcmeHttp01RepositoryShape['findActiveOrderByHostname']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Orders)
                        .where(
                            and(
                                eq(
                                    acmeHttp01Orders.organizationId,
                                    input.organizationId
                                ),
                                eq(acmeHttp01Orders.hostname, input.hostname),
                                inArray(acmeHttp01Orders.status, [
                                    'pending',
                                    'ready',
                                    'processing',
                                ])
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toOrderRecord(row)
            })
        }

        createOrder(
            input: AcmeHttp01CreateOrderInput
        ): ReturnType<AcmeHttp01RepositoryShape['createOrder']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(acmeHttp01Orders)
                        .values({
                            organizationId: input.organizationId,
                            ownerKind: input.ownerKind,
                            ownerId: input.ownerId,
                            idempotencyKey: input.idempotencyKey,
                            requestFingerprint: input.requestFingerprint,
                            hostname: input.hostname,
                            domains: [...input.domains],
                            accountId: input.accountId,
                            authorizations: [],
                            status: 'pending',
                            checkpoint: 'created',
                            attemptCount: 0,
                            certificateSans: [],
                            runMetadata: {},
                            startedAt: input.now,
                            createdAt: input.now,
                            updatedAt: input.now,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toOrderRecord(row)
            })
        }

        updateOrder(input: {
            readonly organizationId: string
            readonly id: string
            readonly patch: AcmeHttp01OrderPatch
        }): ReturnType<AcmeHttp01RepositoryShape['updateOrder']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .update(acmeHttp01Orders)
                        .set(orderPatchValues(input.patch))
                        .where(
                            and(
                                eq(
                                    acmeHttp01Orders.organizationId,
                                    input.organizationId
                                ),
                                eq(acmeHttp01Orders.id, input.id)
                            )
                        )
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toOrderRecord(row)
            })
        }

        listOrders(input: {
            readonly organizationId: string
            readonly status?: AcmeHttp01OrderStatus
            readonly ownerKind?: AcmeHttp01OwnerKind
            readonly ownerId?: string
            readonly hostname?: string
            readonly limit?: number
        }): ReturnType<AcmeHttp01RepositoryShape['listOrders']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const filters = [
                    eq(acmeHttp01Orders.organizationId, input.organizationId),
                ]
                if (input.status !== undefined) {
                    filters.push(eq(acmeHttp01Orders.status, input.status))
                }
                if (input.ownerKind !== undefined) {
                    filters.push(
                        eq(acmeHttp01Orders.ownerKind, input.ownerKind)
                    )
                }
                if (input.ownerId !== undefined) {
                    filters.push(eq(acmeHttp01Orders.ownerId, input.ownerId))
                }
                if (input.hostname !== undefined) {
                    filters.push(eq(acmeHttp01Orders.hostname, input.hostname))
                }
                const limit = Math.min(
                    200,
                    Math.max(1, Math.floor(input.limit ?? 50))
                )
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Orders)
                        .where(and(...filters))
                        .orderBy(
                            desc(acmeHttp01Orders.createdAt),
                            desc(acmeHttp01Orders.id)
                        )
                        .limit(limit)
                )
                return rows.map(toOrderRecord)
            })
        }

        recordAttempt(
            input: AcmeHttp01RecordAttemptInput
        ): ReturnType<AcmeHttp01RepositoryShape['recordAttempt']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(acmeHttp01OrderAttempts)
                        .values({
                            orderId: input.orderId,
                            organizationId: input.organizationId,
                            attemptNumber: input.attemptNumber,
                            kind: input.kind,
                            step: input.step,
                            orderStatus: input.orderStatus,
                            refusalCode: input.refusalCode,
                            refusalDependency: input.refusalDependency,
                            refusalDetail: input.refusalDetail,
                            error: input.error,
                            metadata: input.metadata,
                            actorId: input.actorId,
                            occurredAt: input.occurredAt,
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    throw new Error(
                        'acme_http01_order_attempts insert returned no row'
                    )
                }
                return toAttemptRecord(row)
            })
        }

        listAttempts(input: {
            readonly organizationId: string
            readonly orderId: string
            readonly limit?: number
        }): ReturnType<AcmeHttp01RepositoryShape['listAttempts']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const limit = Math.min(
                    200,
                    Math.max(1, Math.floor(input.limit ?? 100))
                )
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01OrderAttempts)
                        .where(
                            and(
                                eq(
                                    acmeHttp01OrderAttempts.organizationId,
                                    input.organizationId
                                ),
                                eq(
                                    acmeHttp01OrderAttempts.orderId,
                                    input.orderId
                                )
                            )
                        )
                        .orderBy(
                            desc(acmeHttp01OrderAttempts.occurredAt),
                            desc(acmeHttp01OrderAttempts.attemptNumber)
                        )
                        .limit(limit)
                )
                return rows.map(toAttemptRecord)
            })
        }

        createChallenge(
            input: AcmeHttp01CreateChallengeInput
        ): ReturnType<AcmeHttp01RepositoryShape['createChallenge']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(acmeHttp01Challenges)
                        .values({
                            organizationId: input.organizationId,
                            orderId: input.orderId,
                            domain: input.domain,
                            token: input.token,
                            keyAuthorization: input.keyAuthorization,
                            accountThumbprint: input.accountThumbprint,
                            status: 'active',
                            expiresAt: input.expiresAt,
                            createdAt: input.now,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                const row = rows[0]
                return row === undefined ? null : toChallengeRecord(row)
            })
        }

        findChallengesByOrder(input: {
            readonly orderId: string
        }): ReturnType<AcmeHttp01RepositoryShape['findChallengesByOrder']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Challenges)
                        .where(eq(acmeHttp01Challenges.orderId, input.orderId))
                        .orderBy(acmeHttp01Challenges.createdAt)
                )
                return rows.map(toChallengeRecord)
            })
        }

        findActiveChallengeForHandler(input: {
            readonly token: string
            readonly domain: string
            readonly now: Date
        }): ReturnType<
            AcmeHttp01RepositoryShape['findActiveChallengeForHandler']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(acmeHttp01Challenges)
                        .where(
                            and(
                                eq(acmeHttp01Challenges.token, input.token),
                                eq(acmeHttp01Challenges.domain, input.domain),
                                eq(acmeHttp01Challenges.status, 'active'),
                                gt(acmeHttp01Challenges.expiresAt, input.now)
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toChallengeRecord(row)
            })
        }

        consumeChallengesForOrder(input: {
            readonly orderId: string
            readonly now: Date
        }): ReturnType<AcmeHttp01RepositoryShape['consumeChallengesForOrder']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(acmeHttp01Challenges)
                        .set({ status: 'consumed', consumedAt: input.now })
                        .where(
                            and(
                                eq(acmeHttp01Challenges.orderId, input.orderId),
                                eq(acmeHttp01Challenges.status, 'active')
                            )
                        )
                )
            }).pipe(Effect.asVoid)
        }

        revokeChallengesForOrder(input: {
            readonly orderId: string
            readonly now: Date
        }): ReturnType<AcmeHttp01RepositoryShape['revokeChallengesForOrder']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(acmeHttp01Challenges)
                        .set({ status: 'revoked', revokedAt: input.now })
                        .where(
                            and(
                                eq(acmeHttp01Challenges.orderId, input.orderId),
                                eq(acmeHttp01Challenges.status, 'active')
                            )
                        )
                )
            }).pipe(Effect.asVoid)
        }
    }
}
