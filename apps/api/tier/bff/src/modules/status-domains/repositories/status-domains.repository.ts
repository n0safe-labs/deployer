import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    statusPageCustomDomains,
    statusPageDomainVerifications,
    type StatusPageCustomDomainRow,
    type StatusPageDomainVerificationRow,
} from '@deployer/schema/global/platform/status-custom-domain'
import {
    statusPageDomainCertificateVersions,
    statusPageDomainRouteBindings,
    type StatusPageDomainCertificateVersionRow,
    type StatusPageDomainRouteBindingRow,
} from '@deployer/schema/global/platform/status-domain-routing'
import { statusPages } from '@deployer/schema/global/platform/status-page'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    type ActivateStatusDomainCertificateVersionInput,
    type NewStatusDomainCertificateVersionInput,
    type NewStatusDomainInput,
    type NewStatusDomainVerificationInput,
    type StatusDomainCertificateVersionRecord,
    type StatusDomainPageRecord,
    type StatusDomainPageState,
    type StatusDomainPatch,
    type StatusDomainRecord,
    type StatusDomainRepositoryShape,
    type StatusDomainRouteBindingInput,
    type StatusDomainRouteBindingRecord,
    type StatusDomainRouteTarget,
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

function targetOfBinding(
    row: StatusPageDomainRouteBindingRow
): StatusDomainRouteTarget | null {
    switch (row.targetKind) {
        case 'api':
            return { kind: 'api' }
        case 'container': {
            const name = row.targetName?.trim() ?? ''
            if (name === '' || row.targetPort === null) return null
            return { kind: 'container', name, port: row.targetPort }
        }
        case 'url':
            return row.targetUrl === null
                ? null
                : { kind: 'url', url: row.targetUrl }
        default:
            return null
    }
}

const toRouteBinding = (
    row: StatusPageDomainRouteBindingRow
): StatusDomainRouteBindingRecord => ({
    id: row.id,
    domainId: row.domainId,
    organizationId: row.organizationId,
    hostname: row.hostname,
    routeName: row.routeName,
    provider: row.provider,
    routeRef: row.routeRef,
    target: targetOfBinding(row),
    tlsLane: row.tlsLane,
    tlsMode: row.tlsMode,
    status: row.status,
    refusal:
        row.refusalCode === null
            ? null
            : {
                  code: row.refusalCode,
                  dependency: row.refusalDependency ?? 'unknown',
                  manualPath: row.refusalManualPath ?? '',
                  message: row.refusalMessage ?? '',
              },
    publishedAt: row.publishedAt,
    withdrawnAt: row.withdrawnAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

function routeBindingValues(input: StatusDomainRouteBindingInput) {
    return {
        domainId: input.domainId,
        organizationId: input.organizationId,
        hostname: input.hostname,
        routeName: input.routeName,
        provider: input.provider,
        routeRef: input.routeRef,
        targetKind: input.target?.kind ?? null,
        targetName:
            input.target?.kind === 'container' ? input.target.name : null,
        targetPort:
            input.target?.kind === 'container' ? input.target.port : null,
        targetUrl: input.target?.kind === 'url' ? input.target.url : null,
        tlsLane: input.tlsLane,
        tlsMode: input.tlsMode,
        status: input.status,
        refusalCode: input.refusal?.code ?? null,
        refusalDependency: input.refusal?.dependency ?? null,
        refusalManualPath: input.refusal?.manualPath ?? null,
        refusalMessage: input.refusal?.message ?? null,
        publishedAt: input.publishedAt,
        withdrawnAt: input.withdrawnAt,
        updatedAt: input.updatedAt,
    }
}

const toCertificateVersion = (
    row: StatusPageDomainCertificateVersionRow
): StatusDomainCertificateVersionRecord => ({
    id: row.id,
    domainId: row.domainId,
    organizationId: row.organizationId,
    version: row.version,
    status: row.status,
    source: row.source,
    subject: row.subject,
    issuer: row.issuer,
    serial: row.serial,
    fingerprintSha256: row.fingerprintSha256,
    notBefore: row.notBefore,
    notAfter: row.notAfter,
    sans: row.sans,
    nextRenewalAt: row.nextRenewalAt,
    requestedAt: row.requestedAt,
    issuedAt: row.issuedAt,
    createdBy: row.createdBy,
    supersededAt: row.supersededAt,
    createdAt: row.createdAt,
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

    findStatusPageState(
        statusPageId: string,
        organizationId: string
    ): ReturnType<StatusDomainRepositoryShape['findStatusPageState']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({
                        id: statusPages.id,
                        slug: statusPages.slug,
                        isEnabled: statusPages.isEnabled,
                    })
                    .from(statusPages)
                    .where(
                        and(
                            eq(statusPages.id, statusPageId),
                            eq(statusPages.organizationId, organizationId)
                        )
                    )
                    .limit(1)
            )
            if (row === undefined) return null
            const state: StatusDomainPageState = {
                id: row.id,
                slug: row.slug,
                isEnabled: row.isEnabled,
            }
            return state
        })
    }

    findRouteBinding(
        domainId: string
    ): ReturnType<StatusDomainRepositoryShape['findRouteBinding']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageDomainRouteBindings)
                    .where(eq(statusPageDomainRouteBindings.domainId, domainId))
                    .limit(1)
            )
            return row === undefined ? null : toRouteBinding(row)
        })
    }

    upsertRouteBinding(
        input: StatusDomainRouteBindingInput
    ): ReturnType<StatusDomainRepositoryShape['upsertRouteBinding']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const values = routeBindingValues(input)
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(statusPageDomainRouteBindings)
                    .values(values)
                    .onConflictDoUpdate({
                        target: statusPageDomainRouteBindings.domainId,
                        set: {
                            organizationId: values.organizationId,
                            hostname: values.hostname,
                            routeName: values.routeName,
                            provider: values.provider,
                            routeRef: values.routeRef,
                            targetKind: values.targetKind,
                            targetName: values.targetName,
                            targetPort: values.targetPort,
                            targetUrl: values.targetUrl,
                            tlsLane: values.tlsLane,
                            tlsMode: values.tlsMode,
                            status: values.status,
                            refusalCode: values.refusalCode,
                            refusalDependency: values.refusalDependency,
                            refusalManualPath: values.refusalManualPath,
                            refusalMessage: values.refusalMessage,
                            publishedAt: values.publishedAt,
                            withdrawnAt: values.withdrawnAt,
                            updatedAt: values.updatedAt,
                        },
                    })
                    .returning()
            )
            if (row === undefined) {
                throw new Error(
                    'status domain route binding upsert returned no row'
                )
            }
            return toRouteBinding(row)
        })
    }

    listCertificateVersions(
        domainId: string
    ): ReturnType<StatusDomainRepositoryShape['listCertificateVersions']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(statusPageDomainCertificateVersions)
                    .where(
                        eq(
                            statusPageDomainCertificateVersions.domainId,
                            domainId
                        )
                    )
                    .orderBy(desc(statusPageDomainCertificateVersions.version))
            )
            return rows.map(toCertificateVersion)
        })
    }

    recordCertificateVersion(
        input: NewStatusDomainCertificateVersionInput
    ): ReturnType<StatusDomainRepositoryShape['recordCertificateVersion']> {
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

                    const [active] = await tx
                        .select()
                        .from(statusPageDomainCertificateVersions)
                        .where(
                            and(
                                eq(
                                    statusPageDomainCertificateVersions.domainId,
                                    input.domainId
                                ),
                                eq(
                                    statusPageDomainCertificateVersions.status,
                                    'active'
                                )
                            )
                        )
                        .limit(1)
                    // Idempotent retry: the same certificate is already the active
                    // version; keep history unchanged and return it.
                    if (active !== undefined) {
                        if (
                            active.fingerprintSha256 ===
                                input.certificate.fingerprintSha256 &&
                            active.serial === input.certificate.serial &&
                            active.notAfter.getTime() ===
                                input.certificate.notAfter.getTime()
                        ) {
                            return {
                                domain: toDomain(domainRow),
                                version: toCertificateVersion(active),
                            }
                        }
                    }
                    if (active !== undefined) {
                        await tx
                            .update(statusPageDomainCertificateVersions)
                            .set({
                                status: 'superseded',
                                supersededAt: input.at,
                            })
                            .where(
                                eq(
                                    statusPageDomainCertificateVersions.id,
                                    active.id
                                )
                            )
                    }
                    const [latest] = await tx
                        .select({
                            version:
                                statusPageDomainCertificateVersions.version,
                        })
                        .from(statusPageDomainCertificateVersions)
                        .where(
                            eq(
                                statusPageDomainCertificateVersions.domainId,
                                input.domainId
                            )
                        )
                        .orderBy(
                            desc(statusPageDomainCertificateVersions.version)
                        )
                        .limit(1)
                    const [inserted] = await tx
                        .insert(statusPageDomainCertificateVersions)
                        .values({
                            domainId: input.domainId,
                            organizationId: input.organizationId,
                            version: (latest?.version ?? 0) + 1,
                            status: 'active',
                            source: input.source,
                            subject: input.certificate.subject,
                            issuer: input.certificate.issuer,
                            serial: input.certificate.serial,
                            fingerprintSha256:
                                input.certificate.fingerprintSha256,
                            notBefore: input.certificate.notBefore,
                            notAfter: input.certificate.notAfter,
                            sans: [...input.certificate.sans],
                            nextRenewalAt: input.certificate.nextRenewalAt,
                            requestedAt: input.requestedAt,
                            issuedAt: input.issuedAt,
                            createdBy: input.createdBy,
                            supersededAt: null,
                            createdAt: input.at,
                        })
                        .returning()
                    if (inserted === undefined) {
                        throw new Error(
                            'status domain certificate version insert returned no row'
                        )
                    }
                    return {
                        domain: toDomain(domainRow),
                        version: toCertificateVersion(inserted),
                    }
                })
            )
        })
    }

    activateCertificateVersion(
        input: ActivateStatusDomainCertificateVersionInput
    ): ReturnType<StatusDomainRepositoryShape['activateCertificateVersion']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db.transaction(async (tx) => {
                    const [target] = await tx
                        .select()
                        .from(statusPageDomainCertificateVersions)
                        .where(
                            and(
                                eq(
                                    statusPageDomainCertificateVersions.id,
                                    input.versionId
                                ),
                                eq(
                                    statusPageDomainCertificateVersions.domainId,
                                    input.domainId
                                ),
                                eq(
                                    statusPageDomainCertificateVersions.organizationId,
                                    input.organizationId
                                )
                            )
                        )
                        .limit(1)
                    if (target === undefined) return null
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
                    if (target.status === 'active') {
                        return {
                            domain: toDomain(domainRow),
                            version: toCertificateVersion(target),
                        }
                    }
                    await tx
                        .update(statusPageDomainCertificateVersions)
                        .set({ status: 'superseded', supersededAt: input.at })
                        .where(
                            and(
                                eq(
                                    statusPageDomainCertificateVersions.domainId,
                                    input.domainId
                                ),
                                eq(
                                    statusPageDomainCertificateVersions.status,
                                    'active'
                                )
                            )
                        )
                    const [activated] = await tx
                        .update(statusPageDomainCertificateVersions)
                        .set({ status: 'active', supersededAt: null })
                        .where(
                            eq(
                                statusPageDomainCertificateVersions.id,
                                target.id
                            )
                        )
                        .returning()
                    if (activated === undefined) {
                        throw new Error(
                            'status domain certificate version activation returned no row'
                        )
                    }
                    return {
                        domain: toDomain(domainRow),
                        version: toCertificateVersion(activated),
                    }
                })
            )
        })
    }
}

export class StatusDomainRepository {
    static readonly live = StatusDomainRepositoryImpl
}
