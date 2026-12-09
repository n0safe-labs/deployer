import { Effect } from 'effect'

import type {
    ComplianceEvidenceBundleRow,
    DsarRequestRow,
    NewComplianceEvidenceBundleRow,
    NewDsarRequestRow,
} from '@deployer/nest-schema/global/platform/compliance'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ComplianceRepository,
    type ComplianceRepositoryShape,
} from '../repositories/compliance.repository'

import {
    AuditRecorderPort,
    type ComplianceAuditRecord,
} from './compliance.audit-recorder.port'
import {
    DsarSubjectReadPort,
    type DsarSubjectReadPortShape,
} from './compliance.dsar-read.port'
import {
    DsarErasurePort,
    type DsarErasurePortShape,
} from './compliance.erasure.port'
import { ComplianceService } from './compliance.service'

/**
 * In-memory repository and run harness for the compliance specs.
 *
 * A real database is deliberately not opened: every assertion here is about
 * what the service DOES with a source's answer (persist it, caveat it, refuse
 * it), not about SQL. A test overrides only the methods its scenario exercises.
 */
export function storedBundleRow(
    row: NewComplianceEvidenceBundleRow
): ComplianceEvidenceBundleRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: row.organizationId ?? null,
        generatedBy: row.generatedBy,
        generatedAt: row.generatedAt ?? new Date(),
        periodFrom: row.periodFrom,
        periodTo: row.periodTo,
        schemaVersion: row.schemaVersion,
        controlMapVersion: row.controlMapVersion,
        payload: row.payload,
        payloadHash: row.payloadHash,
        signature: row.signature,
        signatureAlgorithm: row.signatureAlgorithm,
        signingKeyId: row.signingKeyId ?? null,
        summary: row.summary,
        caveats: row.caveats ?? [],
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
    }
}

export function storedDsarRow(row: NewDsarRequestRow): DsarRequestRow {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        organizationId: row.organizationId ?? null,
        subjectUserId: row.subjectUserId ?? null,
        subjectEmail: row.subjectEmail,
        kind: row.kind,
        status: row.status,
        requestedBy: row.requestedBy,
        reason: row.reason ?? null,
        refusalCode: row.refusalCode ?? null,
        refusalReason: row.refusalReason ?? null,
        sources: row.sources ?? [],
        artifact: row.artifact ?? null,
        artifactHash: row.artifactHash ?? null,
        completedAt: row.completedAt ?? null,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        updatedAt: new Date('2026-12-01T10:00:01.000Z'),
    }
}

export function fakeRepository(
    overrides: Partial<ComplianceRepositoryShape> = {}
): {
    repository: ComplianceRepositoryShape
    storedBundles: ComplianceEvidenceBundleRow[]
    persistedDsar: NewDsarRequestRow[]
} {
    const storedBundles: ComplianceEvidenceBundleRow[] = []
    const persistedDsar: NewDsarRequestRow[] = []
    const base: ComplianceRepositoryShape = {
        insertBundle: (row) =>
            Effect.sync(() => {
                const written = storedBundleRow(row)
                storedBundles.push(written)
                return written
            }),
        listBundles: () =>
            Effect.succeed({
                rows: storedBundles,
                hasMore: false,
                nextCursor: null,
            }),
        getBundle: (id) =>
            Effect.succeed(
                storedBundles.find((bundle) => bundle.id === id) ?? null
            ),
        insertDsar: (row) =>
            Effect.sync(() => {
                persistedDsar.push(row)
                return storedDsarRow(row)
            }),
        updateDsar: () => Effect.succeed(null),
        listDsar: () =>
            Effect.succeed({ rows: [], hasMore: false, nextCursor: null }),
        getDsar: () => Effect.succeed(null),
        countAuditEvents: () =>
            Effect.succeed({
                available: true as const,
                value: { count: 4 },
            }),
        countAuditEventsByAction: () =>
            Effect.succeed({
                available: true as const,
                value: [{ action: 'deployment-created', count: 2 }],
            }),
        auditChainVerification: () =>
            Effect.succeed({
                available: true as const,
                value: {
                    checked: 5,
                    ok: true,
                    latestCheckpointHash: 'checkpoint-1',
                },
            }),
        retentionPolicies: () =>
            Effect.succeed({
                available: true as const,
                value: [
                    {
                        scope: 'platform_audit',
                        enabled: true,
                        retentionDays: 365,
                        maxRows: null,
                        updatedAt: null,
                    },
                ],
            }),
        retentionRuns: () =>
            Effect.succeed({
                available: true as const,
                value: [
                    {
                        scope: 'platform_audit',
                        status: 'succeeded',
                        runs: 2,
                        lastFinishedAt: null,
                    },
                ],
            }),
        legalHolds: () =>
            Effect.succeed({ available: true as const, value: [] }),
        accessReviewSummary: () =>
            Effect.succeed({
                available: true as const,
                value: {
                    campaignsInPeriod: 1,
                    activeCampaigns: 1,
                    itemsDecided: 3,
                    outcomes: { revoke: 1, keep: 2 },
                    revocationsDecided: 1,
                    revocationsApplied: 1,
                    activeRoleGrants: 5,
                    activeDenyGrants: 1,
                    limitations: [],
                },
            }),
        dsarSummary: () =>
            Effect.succeed({
                available: true as const,
                value: {
                    exports: 1,
                    erasures: 0,
                    completed: 1,
                    refused: 0,
                    failed: 0,
                    refusalsByCode: {},
                },
            }),
        exportManifest: () =>
            Effect.succeed({
                available: true as const,
                value: {
                    format: 'platform-audit/v1' as const,
                    rowCount: 10,
                    boundary: null,
                    limit: 1000,
                },
            }),
        readDsarSubject: () => Effect.succeed({ reads: [], unavailable: [] }),
        dsarOwnership: () =>
            Effect.succeed({ memberships: [], soleOwnerOf: [] }),
        dsarOpenReview: () =>
            Effect.succeed({
                available: true as const,
                open: false,
                reason: null,
            }),
    }
    return {
        repository: { ...base, ...overrides },
        storedBundles,
        persistedDsar,
    }
}

/** Whatever the service effect may require besides the optional DSAR ports. */
type BaseRequirement =
    ComplianceService | ComplianceRepository | AuditRecorderPort | DatabasePort

function provideBase<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    repository: ComplianceRepositoryShape,
    audits: ComplianceAuditRecord[]
) {
    return effect.pipe(
        Effect.provideService(ComplianceService, new ComplianceService.live()),
        Effect.provideService(ComplianceRepository, repository),
        Effect.provideService(AuditRecorderPort, {
            record: (input) =>
                Effect.sync(() => {
                    audits.push(input)
                }),
        }),
        Effect.provideService(DatabasePort, { db: {} as never })
    )
}

/**
 * Run a compliance effect with the service, a fake repository and a recording
 * audit port. The database port is a placeholder: no fake repository method
 * touches it.
 */
export function runWith<A, E>(
    effect: Effect.Effect<A, E, BaseRequirement>,
    repository: ComplianceRepositoryShape,
    audits: ComplianceAuditRecord[]
): Promise<A> {
    return Effect.runPromise(provideBase(effect, repository, audits))
}

/** The same harness plus a fake identity erasure port (the allowed-erasure path). */
export function runWithErasure<A, E>(
    effect: Effect.Effect<A, E, BaseRequirement | DsarErasurePort>,
    repository: ComplianceRepositoryShape,
    audits: ComplianceAuditRecord[],
    erasurePort: DsarErasurePortShape
): Promise<A> {
    return Effect.runPromise(
        provideBase(effect, repository, audits).pipe(
            Effect.provideService(DsarErasurePort, erasurePort)
        )
    )
}

/** The same harness plus a fake subject read port (the export path). */
export function runWithRead<A, E>(
    effect: Effect.Effect<A, E, BaseRequirement | DsarSubjectReadPort>,
    repository: ComplianceRepositoryShape,
    audits: ComplianceAuditRecord[],
    readPort: DsarSubjectReadPortShape
): Promise<A> {
    return Effect.runPromise(
        provideBase(effect, repository, audits).pipe(
            Effect.provideService(DsarSubjectReadPort, readPort)
        )
    )
}
