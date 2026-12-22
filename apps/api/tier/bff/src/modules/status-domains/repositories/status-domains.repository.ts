import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    statusPageCustomDomains,
    statusPageDomainVerifications,
    type StatusPageCustomDomainRow,
    type StatusPageDomainVerificationRow,
} from '@deployer/schema/global/platform/status-custom-domain'
import { statusPages } from '@deployer/schema/global/platform/status-page'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    type NewStatusDomainInput,
    type NewStatusDomainVerificationInput,
    type StatusDomainPageRecord,
    type StatusDomainPatch,
    type StatusDomainRecord,
    type StatusDomainRepositoryShape,
    type StatusDomainVerificationRecord,
} from '../status-domains.port'

const toPage = (row: {
    readonly id: string
    readonly organizationId: string
    readonly rootGroupId: string
    readonly slug: string
}): StatusDomainPageRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    rootGroupId: row.rootGroupId,
    slug: row.slug,
})

const toDomain = (row: StatusPageCustomDomainRow): StatusDomainRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    statusPageId: row.statusPageId,
    hostname: row.hostname,
    challengeType: row.challengeType,
    challengeName: row.challengeName,
    challengeToken: row.challengeToken,
    verificationStatus: row.verificationStatus,
    lastVerifiedAt: row.lastVerifiedAt,
    verificationError: row.verificationError,
    tlsStatus: row.tlsStatus,
    certificateSubject: row.certificateSubject,
    certificateIssuer: row.certificateIssuer,
    certificateSerial: row.certificateSerial,
    certificateFingerprintSha256: row.certificateFingerprintSha256,
    certificateNotBefore: row.certificateNotBefore,
    certificateNotAfter: row.certificateNotAfter,
    certificateSans: row.certificateSans,
    tlsLastError: row.tlsLastError,
    tlsRequestedAt: row.tlsRequestedAt,
    tlsIssuedAt: row.tlsIssuedAt,
    tlsNextRenewalAt: row.tlsNextRenewalAt,
    isActive: row.isActive,
    rowVersion: row.rowVersion,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toVerification = (
    row: StatusPageDomainVerificationRow
): StatusDomainVerificationRecord => ({
    id: row.id,
    domainId: row.domainId,
    checkedAt: row.checkedAt,
    outcome: row.outcome,
    dependency: row.dependency,
    error: row.error,
    detail: row.detail,
    checkedBy: row.checkedBy,
})

function patchSet(patch: StatusDomainPatch) {
    return {
        ...(patch.verificationStatus === undefined
            ? {}
            : { verificationStatus: patch.verificationStatus }),
        ...(patch.lastVerifiedAt === undefined
            ? {}
            : { lastVerifiedAt: patch.lastVerifiedAt }),
        ...(patch.verificationError === undefined
            ? {}
            : { verificationError: patch.verificationError }),
        ...(patch.tlsStatus === undefined
            ? {}
            : { tlsStatus: patch.tlsStatus }),
        ...(patch.certificateSubject === undefined
            ? {}
            : { certificateSubject: patch.certificateSubject }),
        ...(patch.certificateIssuer === undefined
            ? {}
            : { certificateIssuer: patch.certificateIssuer }),
        ...(patch.certificateSerial === undefined
            ? {}
            : { certificateSerial: patch.certificateSerial }),
        ...(patch.certificateFingerprintSha256 === undefined
            ? {}
            : {
                  certificateFingerprintSha256:
                      patch.certificateFingerprintSha256,
              }),
        ...(patch.certificateNotBefore === undefined
            ? {}
            : { certificateNotBefore: patch.certificateNotBefore }),
        ...(patch.certificateNotAfter === undefined
            ? {}
            : { certificateNotAfter: patch.certificateNotAfter }),
        ...(patch.certificateSans === undefined
            ? {}
            : { certificateSans: [...patch.certificateSans] }),
        ...(patch.tlsLastError === undefined
            ? {}
            : { tlsLastError: patch.tlsLastError }),
        ...(patch.tlsRequestedAt === undefined
            ? {}
            : { tlsRequestedAt: patch.tlsRequestedAt }),
        ...(patch.tlsIssuedAt === undefined
            ? {}
            : { tlsIssuedAt: patch.tlsIssuedAt }),
        ...(patch.tlsNextRenewalAt === undefined
            ? {}
            : { tlsNextRenewalAt: patch.tlsNextRenewalAt }),
        ...(patch.updatedBy === undefined
            ? {}
            : { updatedBy: patch.updatedBy }),
        updatedAt: new Date(),
        rowVersion: sql`${statusPageCustomDomains.rowVersion} + 1`,
    }
}

const newDomainValues = (input: NewStatusDomainInput) => ({
    organizationId: input.organizationId,
    statusPageId: input.statusPageId,
    hostname: input.hostname,
    challengeType: input.challengeType,
    challengeName: input.challengeName,
    challengeToken: input.challengeToken,
    createdBy: input.createdBy,
    updatedBy: input.createdBy,
})

const verificationValues = (input: NewStatusDomainVerificationInput) => ({
    domainId: input.domainId,
    checkedAt: input.checkedAt,
    outcome: input.outcome,
    dependency: input.dependency,
    error: input.error,
    detail: input.detail,
    checkedBy: input.checkedBy,
})

class StatusDomainRepositoryImpl implements StatusDomainRepositoryShape {
    findStatusPageByRootGroupId(
        rootGroupId: string,
        organizationId: string
    ): ReturnType<StatusDomainRepositoryShape['findStatusPageByRootGroupId']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({
                        id: statusPages.id,
                        organizationId: statusPages.organizationId,
                        rootGroupId: statusPages.rootGroupId,
                        slug: statusPages.slug,
                    })
                    .from(statusPages)
                    .where(
                        and(
                            eq(statusPages.rootGroupId, rootGroupId),
                            eq(statusPages.organizationId, organizationId)
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toPage(row)
        })
    }

    ensureStatusPageForRoot(
        input: Parameters<
            StatusDomainRepositoryShape['ensureStatusPageForRoot']
        >[0]
    ): ReturnType<StatusDomainRepositoryShape['ensureStatusPageForRoot']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const existing = yield* storage(database, (db) =>
                db
                    .select({
                        id: statusPages.id,
                        organizationId: statusPages.organizationId,
                        rootGroupId: statusPages.rootGroupId,
                        slug: statusPages.slug,
                    })
                    .from(statusPages)
                    .where(
                        and(
                            eq(statusPages.rootGroupId, input.rootGroupId),
                            eq(statusPages.organizationId, input.organizationId)
                        )
                    )
                    .limit(1)
            )
            if (existing[0] !== undefined) return toPage(existing[0])

            const inserted = yield* storage(database, (db) =>
                db
                    .insert(statusPages)
                    .values({
                        organizationId: input.organizationId,
                        rootGroupId: input.rootGroupId,
                        slug: input.slug,
                        title: input.title,
                        message: '',
                        description: '',
                        isEnabled: false,
                        createdBy: null,
                    })
                    .onConflictDoNothing()
                    .returning({
                        id: statusPages.id,
                        organizationId: statusPages.organizationId,
                        rootGroupId: statusPages.rootGroupId,
                        slug: statusPages.slug,
                    })
            )
            if (inserted[0] !== undefined) return toPage(inserted[0])

            // A concurrent writer or slug collision raced us. Only a page for
            // THIS root is ours; a slug collision with another root returns null
            // so the service can retry with its root-derived fallback slug.
            const raced = yield* storage(database, (db) =>
                db
                    .select({
                        id: statusPages.id,
                        organizationId: statusPages.organizationId,
                        rootGroupId: statusPages.rootGroupId,
                        slug: statusPages.slug,
                    })
                    .from(statusPages)
                    .where(
                        and(
                            eq(statusPages.rootGroupId, input.rootGroupId),
                            eq(statusPages.organizationId, input.organizationId)
                        )
                    )
                    .limit(1)
            )
            return raced[0] === undefined ? null : toPage(raced[0])
        })
    }

    findDomainByHostname(
        hostname: string
    ): ReturnType<StatusDomainRepositoryShape['findDomainByHostname']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({ id: statusPageCustomDomains.id })
                    .from(statusPageCustomDomains)
                    .where(eq(statusPageCustomDomains.hostname, hostname))
                    .limit(1)
            )
            return row === undefined ? null : { id: row.id }
        })
    }

    listDomains(
        statusPageId: string,
        organizationId: string
    ): ReturnType<StatusDomainRepositoryShape['listDomains']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageCustomDomains)
                    .where(
                        and(
                            eq(
                                statusPageCustomDomains.statusPageId,
                                statusPageId
                            ),
                            eq(
                                statusPageCustomDomains.organizationId,
                                organizationId
                            )
                        )
                    )
                    .orderBy(
                        desc(statusPageCustomDomains.createdAt),
                        asc(statusPageCustomDomains.id)
                    )
                    .limit(200)
            )
            return rows.map(toDomain)
        })
    }

    findDomainForRoot(
        input: Parameters<StatusDomainRepositoryShape['findDomainForRoot']>[0]
    ): ReturnType<StatusDomainRepositoryShape['findDomainForRoot']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({ domain: statusPageCustomDomains })
                    .from(statusPageCustomDomains)
                    .innerJoin(
                        statusPages,
                        eq(statusPageCustomDomains.statusPageId, statusPages.id)
                    )
                    .where(
                        and(
                            eq(statusPageCustomDomains.id, input.domainId),
                            eq(
                                statusPageCustomDomains.organizationId,
                                input.organizationId
                            ),
                            eq(
                                statusPages.organizationId,
                                input.organizationId
                            ),
                            eq(statusPages.rootGroupId, input.rootGroupId)
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toDomain(row.domain)
        })
    }

    insertDomain(
        input: NewStatusDomainInput
    ): ReturnType<StatusDomainRepositoryShape['insertDomain']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageCustomDomains)
                    .values(newDomainValues(input))
                    .onConflictDoNothing({
                        target: statusPageCustomDomains.hostname,
                    })
                    .returning()
            )
            return row === undefined ? null : toDomain(row)
        })
    }

    updateDomain(
        input: Parameters<StatusDomainRepositoryShape['updateDomain']>[0]
    ): ReturnType<StatusDomainRepositoryShape['updateDomain']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(statusPageCustomDomains)
                    .set(patchSet(input.patch))
                    .where(
                        and(
                            eq(statusPageCustomDomains.id, input.domainId),
                            eq(
                                statusPageCustomDomains.organizationId,
                                input.organizationId
                            ),
                            eq(
                                statusPageCustomDomains.statusPageId,
                                input.statusPageId
                            ),
                            eq(
                                statusPageCustomDomains.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning()
            )
            return row === undefined ? null : toDomain(row)
        })
    }

    deleteDomain(
        input: Parameters<StatusDomainRepositoryShape['deleteDomain']>[0]
    ): ReturnType<StatusDomainRepositoryShape['deleteDomain']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .delete(statusPageCustomDomains)
                    .where(
                        and(
                            eq(statusPageCustomDomains.id, input.domainId),
                            eq(
                                statusPageCustomDomains.organizationId,
                                input.organizationId
                            ),
                            eq(
                                statusPageCustomDomains.statusPageId,
                                input.statusPageId
                            ),
                            eq(
                                statusPageCustomDomains.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: statusPageCustomDomains.id })
            )
            return rows.length > 0
        })
    }

    recordVerification(
        input: Parameters<StatusDomainRepositoryShape['recordVerification']>[0]
    ): ReturnType<StatusDomainRepositoryShape['recordVerification']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db.transaction(async (tx) => {
                    const [domainRow] = await tx
                        .update(statusPageCustomDomains)
                        .set(patchSet(input.patch))
                        .where(
                            and(
                                eq(statusPageCustomDomains.id, input.domainId),
                                eq(
                                    statusPageCustomDomains.organizationId,
                                    input.organizationId
                                ),
                                eq(
                                    statusPageCustomDomains.statusPageId,
                                    input.statusPageId
                                ),
                                eq(
                                    statusPageCustomDomains.rowVersion,
                                    input.expectedRowVersion
                                )
                            )
                        )
                        .returning()
                    if (domainRow === undefined) return null
                    const [attemptRow] = await tx
                        .insert(statusPageDomainVerifications)
                        .values(verificationValues(input.attempt))
                        .returning()
                    if (attemptRow === undefined) {
                        throw new Error(
                            'status domain verification insert returned no row'
                        )
                    }
                    return {
                        domain: toDomain(domainRow),
                        attempt: toVerification(attemptRow),
                    }
                })
            )
        })
    }

    listVerifications(
        input: Parameters<StatusDomainRepositoryShape['listVerifications']>[0]
    ): ReturnType<StatusDomainRepositoryShape['listVerifications']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const limit = Math.min(Math.max(Math.trunc(input.limit), 1), 200)
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageDomainVerifications)
                    .where(
                        eq(
                            statusPageDomainVerifications.domainId,
                            input.domainId
                        )
                    )
                    .orderBy(
                        desc(statusPageDomainVerifications.checkedAt),
                        desc(statusPageDomainVerifications.id)
                    )
                    .limit(limit)
            )
            return rows.map(toVerification)
        })
    }
}

export class StatusDomainRepository {
    static readonly live = StatusDomainRepositoryImpl
}
