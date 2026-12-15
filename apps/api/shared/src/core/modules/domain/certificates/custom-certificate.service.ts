import { and, asc, desc, eq, lte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    tlsCertificateAssignments,
    tlsCertificateVersions,
} from '@deployer/schema/global/project/domain'

import { DatabasePort, StorageFailure, storage } from '../../database/storage'
import {
    TlsCertificateConflict,
    TlsCertificateInvalid,
    TlsCertificateNotFound,
} from '../errors/tls-certificate-errors'

import {
    certificateCoversHost,
    certificateMatchesPrivateKey,
    normalizeCertificateHost,
    parseCertificateChain,
} from './certificate-pem'

import type { ParsedCertificateChain } from './certificate-pem'

export type TlsCertificateSource = 'uploaded' | 'acme'
export type TlsCertificateStatus = 'active' | 'superseded' | 'revoked'

export type TlsCertificateView = {
    readonly id: string
    readonly host: string
    readonly domains: string[]
    readonly version: number
    readonly source: TlsCertificateSource
    readonly status: TlsCertificateStatus
    readonly fingerprintSha256: string
    readonly serialNumber: string
    readonly issuer: string | null
    readonly subject: string | null
    readonly notBefore: string
    readonly notAfter: string
    readonly supersedesId: string | null
    readonly revokedAt: string | null
    readonly revokedReason: string | null
    readonly createdAt: string
}

export type TlsCertificateAssignmentView = {
    readonly id: string
    readonly hostname: string
    readonly projectDomainId: string | null
    readonly certificateId: string
    readonly version: number
    readonly assignedBy: string | null
    readonly assignedAt: string
}

export type CustomCertificateFailure =
    | StorageFailure
    | TlsCertificateInvalid
    | TlsCertificateNotFound
    | TlsCertificateConflict

export type TlsCertificateRecord = Pick<
    typeof tlsCertificateVersions.$inferSelect,
    | 'id'
    | 'host'
    | 'domains'
    | 'version'
    | 'source'
    | 'status'
    | 'fingerprintSha256'
    | 'serialNumber'
    | 'issuer'
    | 'subject'
    | 'notBefore'
    | 'notAfter'
    | 'supersedesId'
    | 'revokedAt'
    | 'revokedReason'
    | 'createdAt'
>

export type TlsCertificateAssignmentRecord = Pick<
    typeof tlsCertificateAssignments.$inferSelect,
    | 'id'
    | 'hostname'
    | 'projectDomainId'
    | 'certificateId'
    | 'assignedBy'
    | 'assignedAt'
>

const certificateViewColumns = {
    id: tlsCertificateVersions.id,
    host: tlsCertificateVersions.host,
    domains: tlsCertificateVersions.domains,
    version: tlsCertificateVersions.version,
    source: tlsCertificateVersions.source,
    status: tlsCertificateVersions.status,
    fingerprintSha256: tlsCertificateVersions.fingerprintSha256,
    serialNumber: tlsCertificateVersions.serialNumber,
    issuer: tlsCertificateVersions.issuer,
    subject: tlsCertificateVersions.subject,
    notBefore: tlsCertificateVersions.notBefore,
    notAfter: tlsCertificateVersions.notAfter,
    supersedesId: tlsCertificateVersions.supersedesId,
    revokedAt: tlsCertificateVersions.revokedAt,
    revokedReason: tlsCertificateVersions.revokedReason,
    createdAt: tlsCertificateVersions.createdAt,
} as const

const assignmentViewColumns = {
    id: tlsCertificateAssignments.id,
    hostname: tlsCertificateAssignments.hostname,
    projectDomainId: tlsCertificateAssignments.projectDomainId,
    certificateId: tlsCertificateAssignments.certificateId,
    assignedBy: tlsCertificateAssignments.assignedBy,
    assignedAt: tlsCertificateAssignments.assignedAt,
} as const

/** Map a certificate row (without the sealed key) to its public view. */
export function toTlsCertificateView(
    row: TlsCertificateRecord
): TlsCertificateView {
    return {
        id: row.id,
        host: row.host,
        domains: [...row.domains],
        version: row.version,
        source: row.source,
        status: row.status,
        fingerprintSha256: row.fingerprintSha256,
        serialNumber: row.serialNumber,
        issuer: row.issuer,
        subject: row.subject,
        notBefore: row.notBefore.toISOString(),
        notAfter: row.notAfter.toISOString(),
        supersedesId: row.supersedesId,
        revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
        revokedReason: row.revokedReason,
        createdAt: row.createdAt.toISOString(),
    }
}

export function toTlsCertificateAssignmentView(
    row: TlsCertificateAssignmentRecord,
    version: number
): TlsCertificateAssignmentView {
    return {
        id: row.id,
        hostname: row.hostname,
        projectDomainId: row.projectDomainId,
        certificateId: row.certificateId,
        version,
        assignedBy: row.assignedBy,
        assignedAt: row.assignedAt.toISOString(),
    }
}

export type PrepareTlsUploadInput = {
    readonly host: string
    readonly certificateChainPem: string
    readonly privateKeyPem: string
    readonly assignHostname?: string | null
    readonly source?: TlsCertificateSource
    readonly domains?: readonly string[]
}

export type PreparedTlsUpload = {
    readonly host: string
    readonly parsed: ParsedCertificateChain
    readonly domains: string[]
    readonly assignHostname: string | null
}

/**
 * Validate an uploaded certificate/key pair without touching the database.
 *
 * Throws `TlsCertificateInvalid` for a bad host, unparseable chain, mismatched or
 * expired certificate, uncovered host/assignment, or invalid ACME domains.
 */
export function prepareUpload(
    input: PrepareTlsUploadInput,
    now: Date = new Date()
): PreparedTlsUpload {
    const host = normalizeCertificateHost(input.host)
    const parsed = parseCertificateChain(input.certificateChainPem)
    if (
        !certificateMatchesPrivateKey(
            parsed.leafCertificate,
            input.privateKeyPem
        )
    ) {
        throw new TlsCertificateInvalid({
            reason: 'Private key does not match the leaf certificate.',
        })
    }
    if (parsed.notAfter.getTime() <= now.getTime()) {
        throw new TlsCertificateInvalid({
            reason: 'The certificate has expired.',
        })
    }
    if (!certificateCoversHost(parsed.domains, host)) {
        throw new TlsCertificateInvalid({
            reason: `Certificate does not cover host '${host}'.`,
        })
    }

    let domains = [...parsed.domains]
    if (
        input.source === 'acme' &&
        input.domains !== undefined &&
        input.domains.length > 0
    ) {
        const normalized: string[] = []
        for (const domain of input.domains) {
            const value = normalizeCertificateHost(domain)
            if (!normalized.includes(value)) normalized.push(value)
        }
        domains = normalized
    }
    if (!domains.includes(host)) domains.push(host)

    let assignHostname: string | null = null
    const rawAssign = input.assignHostname?.trim() ?? ''
    if (rawAssign !== '') {
        assignHostname = normalizeCertificateHost(rawAssign)
        if (!certificateCoversHost(parsed.domains, assignHostname)) {
            throw new TlsCertificateInvalid({
                reason: `Certificate does not cover hostname '${assignHostname}'.`,
            })
        }
    }

    return { host, parsed, domains, assignHostname }
}

/**
 * Validate that `hostname` may be assigned to a certificate row.
 *
 * Returns the normalized hostname; throws `TlsCertificateConflict` for a non-active
 * certificate or `TlsCertificateInvalid` for a bad/uncovered hostname.
 */
export function assertCertificateAssignable(
    certificate: {
        readonly status: string
        readonly domains: readonly string[]
    },
    hostname: string
): string {
    if (certificate.status !== 'active') {
        throw new TlsCertificateConflict({
            reason: 'Only an active certificate can be assigned.',
        })
    }
    const normalized = normalizeCertificateHost(hostname)
    if (!certificateCoversHost(certificate.domains, normalized)) {
        throw new TlsCertificateInvalid({
            reason: `Certificate does not cover hostname '${normalized}'.`,
        })
    }
    return normalized
}

export type UploadTlsCertificateInput = PrepareTlsUploadInput & {
    readonly projectDomainId?: string | null
    readonly createdBy: string | null
}

export type AssignTlsCertificateInput = {
    readonly certificateId: string
    readonly hostname: string
    readonly projectDomainId?: string | null
    readonly assignedBy: string | null
}

export type RevokeTlsCertificateInput = {
    readonly certificateId: string
    readonly reason: string
}

export type CustomCertificateServiceShape = {
    readonly listCertificates: () => Effect.Effect<
        TlsCertificateView[],
        StorageFailure
    >
    readonly listAssignments: () => Effect.Effect<
        TlsCertificateAssignmentView[],
        StorageFailure
    >
    readonly upload: (input: UploadTlsCertificateInput) => Effect.Effect<
        {
            certificate: TlsCertificateView
            assignment: TlsCertificateAssignmentView | null
        },
        CustomCertificateFailure
    >
    readonly assign: (
        input: AssignTlsCertificateInput
    ) => Effect.Effect<
        { assignment: TlsCertificateAssignmentView },
        CustomCertificateFailure
    >
    readonly revoke: (input: RevokeTlsCertificateInput) => Effect.Effect<
        {
            certificate: TlsCertificateView
            removedAssignments: number
        },
        CustomCertificateFailure
    >
    readonly listRenewalCandidates: (input: {
        readonly withinDays: number
        readonly now: Date
    }) => Effect.Effect<TlsCertificateView[], StorageFailure>
    readonly getCertificate: (
        certificateId: string
    ) => Effect.Effect<TlsCertificateView | null, StorageFailure>
}

const attempted = <A>(
    run: () => A
): Effect.Effect<A, TlsCertificateInvalid | TlsCertificateConflict> =>
    Effect.try({
        try: run,
        catch: (error) => {
            if (
                error instanceof TlsCertificateInvalid ||
                error instanceof TlsCertificateConflict
            ) {
                return error
            }
            return new TlsCertificateInvalid({
                reason:
                    error instanceof Error
                        ? error.message
                        : 'Invalid certificate input.',
            })
        },
    })

export class CustomCertificateService extends Context.Service<
    CustomCertificateService,
    CustomCertificateServiceShape
>()('shared/CustomCertificateService') {
    static readonly live = class CustomCertificateServiceImpl implements CustomCertificateServiceShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            private readonly now: () => Date = () => new Date()
        ) {}

        listCertificates(): ReturnType<
            CustomCertificateServiceShape['listCertificates']
        > {
            return storage(this.database, (db) =>
                db
                    .select(certificateViewColumns)
                    .from(tlsCertificateVersions)
                    .orderBy(
                        asc(tlsCertificateVersions.host),
                        desc(tlsCertificateVersions.version)
                    )
            ).pipe(Effect.map((rows) => rows.map(toTlsCertificateView)))
        }

        listAssignments(): ReturnType<
            CustomCertificateServiceShape['listAssignments']
        > {
            return storage(this.database, (db) =>
                db
                    .select({
                        ...assignmentViewColumns,
                        version: tlsCertificateVersions.version,
                    })
                    .from(tlsCertificateAssignments)
                    .innerJoin(
                        tlsCertificateVersions,
                        eq(
                            tlsCertificateAssignments.certificateId,
                            tlsCertificateVersions.id
                        )
                    )
                    .orderBy(asc(tlsCertificateAssignments.hostname))
            ).pipe(
                Effect.map((rows) =>
                    rows.map((row) =>
                        toTlsCertificateAssignmentView(row, row.version)
                    )
                )
            )
        }

        upload(
            input: UploadTlsCertificateInput
        ): ReturnType<CustomCertificateServiceShape['upload']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const prepared = yield* attempted(() =>
                    prepareUpload(input, now)
                )
                const database = this.database
                const result = yield* storage(database, (db) =>
                    db.transaction(async (tx) => {
                        const [latest] = await tx
                            .select({ version: tlsCertificateVersions.version })
                            .from(tlsCertificateVersions)
                            .where(
                                eq(tlsCertificateVersions.host, prepared.host)
                            )
                            .orderBy(desc(tlsCertificateVersions.version))
                            .limit(1)
                        const [active] = await tx
                            .select({ id: tlsCertificateVersions.id })
                            .from(tlsCertificateVersions)
                            .where(
                                and(
                                    eq(
                                        tlsCertificateVersions.host,
                                        prepared.host
                                    ),
                                    eq(tlsCertificateVersions.status, 'active')
                                )
                            )
                            .limit(1)
                        const version = (latest?.version ?? 0) + 1
                        if (active !== undefined) {
                            await tx
                                .update(tlsCertificateVersions)
                                .set({ status: 'superseded', updatedAt: now })
                                .where(eq(tlsCertificateVersions.id, active.id))
                        }
                        const [inserted] = await tx
                            .insert(tlsCertificateVersions)
                            .values({
                                host: prepared.host,
                                domains: prepared.domains,
                                source: input.source ?? 'uploaded',
                                version,
                                status: 'active',
                                certificateChainPem: input.certificateChainPem,
                                privateKeySealed: input.privateKeyPem,
                                fingerprintSha256:
                                    prepared.parsed.fingerprintSha256,
                                serialNumber: prepared.parsed.serialNumber,
                                issuer: prepared.parsed.issuer,
                                subject: prepared.parsed.subject,
                                notBefore: prepared.parsed.notBefore,
                                notAfter: prepared.parsed.notAfter,
                                supersedesId: active?.id ?? null,
                                createdBy: input.createdBy,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning(certificateViewColumns)
                        if (inserted === undefined) {
                            throw new Error(
                                'TLS certificate insert returned no row'
                            )
                        }
                        let assignment: TlsCertificateAssignmentRecord | null =
                            null
                        if (prepared.assignHostname !== null) {
                            const [assignmentRow] = await tx
                                .insert(tlsCertificateAssignments)
                                .values({
                                    hostname: prepared.assignHostname,
                                    projectDomainId:
                                        input.projectDomainId ?? null,
                                    certificateId: inserted.id,
                                    assignedBy: input.createdBy,
                                    assignedAt: now,
                                })
                                .onConflictDoUpdate({
                                    target: tlsCertificateAssignments.hostname,
                                    set: {
                                        certificateId: inserted.id,
                                        projectDomainId:
                                            input.projectDomainId ?? null,
                                        assignedBy: input.createdBy,
                                        assignedAt: now,
                                    },
                                })
                                .returning(assignmentViewColumns)
                            if (assignmentRow === undefined) {
                                throw new Error(
                                    'TLS certificate assignment upsert returned no row'
                                )
                            }
                            assignment = assignmentRow
                        }
                        return { certificate: inserted, assignment, version }
                    })
                )
                return {
                    certificate: toTlsCertificateView(result.certificate),
                    assignment:
                        result.assignment === null
                            ? null
                            : toTlsCertificateAssignmentView(
                                  result.assignment,
                                  result.version
                              ),
                }
            })
        }

        assign(
            input: AssignTlsCertificateInput
        ): ReturnType<CustomCertificateServiceShape['assign']> {
            return Effect.gen({ self: this }, function* () {
                const database = this.database
                const [certificate] = yield* storage(database, (db) =>
                    db
                        .select({
                            status: tlsCertificateVersions.status,
                            domains: tlsCertificateVersions.domains,
                            version: tlsCertificateVersions.version,
                        })
                        .from(tlsCertificateVersions)
                        .where(
                            eq(tlsCertificateVersions.id, input.certificateId)
                        )
                        .limit(1)
                )
                if (certificate === undefined) {
                    return yield* Effect.fail(
                        new TlsCertificateNotFound({
                            certificateId: input.certificateId,
                        })
                    )
                }
                const hostname = yield* attempted(() =>
                    assertCertificateAssignable(certificate, input.hostname)
                )
                const now = this.now()
                const [assignmentRow] = yield* storage(database, (db) =>
                    db
                        .insert(tlsCertificateAssignments)
                        .values({
                            hostname,
                            projectDomainId: input.projectDomainId ?? null,
                            certificateId: input.certificateId,
                            assignedBy: input.assignedBy,
                            assignedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: tlsCertificateAssignments.hostname,
                            set: {
                                certificateId: input.certificateId,
                                projectDomainId: input.projectDomainId ?? null,
                                assignedBy: input.assignedBy,
                                assignedAt: now,
                            },
                        })
                        .returning(assignmentViewColumns)
                )
                if (assignmentRow === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'TLS certificate assignment upsert returned no row'
                            ),
                        })
                    )
                }
                return {
                    assignment: toTlsCertificateAssignmentView(
                        assignmentRow,
                        certificate.version
                    ),
                }
            })
        }

        revoke(
            input: RevokeTlsCertificateInput
        ): ReturnType<CustomCertificateServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const database = this.database
                const now = this.now()
                const [existing] = yield* storage(database, (db) =>
                    db
                        .select(certificateViewColumns)
                        .from(tlsCertificateVersions)
                        .where(
                            eq(tlsCertificateVersions.id, input.certificateId)
                        )
                        .limit(1)
                )
                if (existing === undefined) {
                    return yield* Effect.fail(
                        new TlsCertificateNotFound({
                            certificateId: input.certificateId,
                        })
                    )
                }
                if (existing.status === 'revoked') {
                    return yield* Effect.fail(
                        new TlsCertificateConflict({
                            reason: 'Certificate is already revoked.',
                        })
                    )
                }
                const result = yield* storage(database, (db) =>
                    db.transaction(async (tx) => {
                        const [updated] = await tx
                            .update(tlsCertificateVersions)
                            .set({
                                status: 'revoked',
                                revokedAt: now,
                                revokedReason: input.reason,
                                updatedAt: now,
                            })
                            .where(
                                eq(
                                    tlsCertificateVersions.id,
                                    input.certificateId
                                )
                            )
                            .returning(certificateViewColumns)
                        if (updated === undefined) {
                            throw new Error(
                                'TLS certificate revoke returned no row'
                            )
                        }
                        const removed = await tx
                            .delete(tlsCertificateAssignments)
                            .where(
                                eq(
                                    tlsCertificateAssignments.certificateId,
                                    input.certificateId
                                )
                            )
                            .returning({ id: tlsCertificateAssignments.id })
                        return {
                            certificate: updated,
                            removedAssignments: removed.length,
                        }
                    })
                )
                return {
                    certificate: toTlsCertificateView(result.certificate),
                    removedAssignments: result.removedAssignments,
                }
            })
        }

        listRenewalCandidates(input: {
            readonly withinDays: number
            readonly now: Date
        }): ReturnType<CustomCertificateServiceShape['listRenewalCandidates']> {
            const cutoff = new Date(
                input.now.getTime() + input.withinDays * 24 * 60 * 60 * 1000
            )
            return storage(this.database, (db) =>
                db
                    .select(certificateViewColumns)
                    .from(tlsCertificateVersions)
                    .where(
                        and(
                            eq(tlsCertificateVersions.status, 'active'),
                            eq(tlsCertificateVersions.source, 'acme'),
                            lte(tlsCertificateVersions.notAfter, cutoff)
                        )
                    )
                    .orderBy(asc(tlsCertificateVersions.notAfter))
            ).pipe(Effect.map((rows) => rows.map(toTlsCertificateView)))
        }

        getCertificate(
            certificateId: string
        ): ReturnType<CustomCertificateServiceShape['getCertificate']> {
            return storage(this.database, (db) =>
                db
                    .select(certificateViewColumns)
                    .from(tlsCertificateVersions)
                    .where(eq(tlsCertificateVersions.id, certificateId))
                    .limit(1)
            ).pipe(
                Effect.map((rows) => {
                    const row = rows[0]
                    return row === undefined ? null : toTlsCertificateView(row)
                })
            )
        }
    }
}
