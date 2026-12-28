import { Context, Effect } from 'effect'

import type {
    ComplianceBundleSummary,
    ComplianceEvidenceBundleRow,
    ComplianceSignatureAlgorithm,
    DsarRefusalCodeRecord,
    DsarRequestRow,
    DsarSourceRecord,
    NewComplianceEvidenceBundleRow,
    NewDsarRequestRow,
} from '@deployer/schema/global/platform/compliance'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import {
    callIdentityGovernance,
    callIdentityInternal,
    callOrchestratorPlatform,
} from './platform-internal.client'
import type { DsarExportSource } from '../domain/compliance.dsar'
import { verifyPlatformAuditChain } from '../services/platform-audit.verify'

/**
 * Contract access for compliance evidence and DSAR requests (`B07`).
 *
 * The platform tables (`compliance_evidence_bundles`, `dsar_requests`,
 * `platform_audit*`, `audit_legal_holds`, `retention_*`) are owned by the
 * orchestrator platform host; identity tables (`auth_audit_events`,
 * `authz_grants`, `organization_member`, access-review rows, …) are read
 * through identity's governance and store internal contracts. This repository
 * holds no direct database handle.
 */

/** The three scopes migration 0137 defines. Kept local so a typo is a compile error. */
export type ComplianceRetentionScope =
    'platform_audit' | 'auth_audit' | 'runtime_logs'

/**
 * A read result that distinguishes "the answer is zero" from "the source is not
 * readable". The caller must not collapse the second into the first.
 */
export type EvidenceSourceResult<T> =
    | { readonly available: true; readonly value: T }
    | { readonly available: false; readonly reason: string }

export type AuditCountFilter = {
    readonly from: Date
    readonly to: Date
    /** Exact action, or a trailing-`*` prefix such as `deployment-*`. */
    readonly action?: string
    readonly resourceType?: string
}

export type AuditActionCount = {
    readonly action: string
    readonly count: number
}

export type AuditChainEvidence = {
    readonly checked: number
    readonly ok: boolean
    readonly latestCheckpointHash: string | null
}

export type RetentionPolicyFact = {
    readonly scope: string
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedAt: string | null
}

export type RetentionRunFact = {
    readonly scope: string
    readonly status: string
    readonly runs: number
    readonly lastFinishedAt: string | null
}

export type LegalHoldFact = {
    readonly id: string
    readonly scope: string
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly windowFrom: string | null
    readonly windowTo: string | null
    readonly reason: string
    readonly createdBy: string
    readonly createdAt: string | null
}

export type AccessReviewSummaryFacts = {
    /** Campaigns created in the period, and how many are active right now. */
    readonly campaignsInPeriod: number
    readonly activeCampaigns: number
    /** Items a reviewer decided inside the period, by decision. */
    readonly itemsDecided: number
    readonly outcomes: Readonly<Record<string, number>>
    /** Items decided `revoke` in the period. */
    readonly revocationsDecided: number
    /** Revocations identity CONFIRMED applied inside the period. */
    readonly revocationsApplied: number
    /** Live grants in `authz_grants`, the role/grant count CC6.1 asks for. */
    readonly activeRoleGrants: number
    readonly activeDenyGrants: number
    readonly limitations: readonly string[]
}

export type DsarSummaryFacts = {
    readonly exports: number
    readonly erasures: number
    readonly completed: number
    readonly refused: number
    readonly failed: number
    readonly refusalsByCode: Readonly<Record<string, number>>
}

export type ExportManifestFacts = {
    readonly format: 'platform-audit/v1'
    readonly rowCount: number
    readonly boundary: {
        readonly id: number
        readonly occurredAt: string
        readonly hash: string
    } | null
    readonly limit: number
}

export type DsarSubjectRowSet = {
    readonly source: DsarExportSource
    readonly rows: readonly Readonly<Record<string, unknown>>[]
}

export type DsarSubjectRead = {
    readonly reads: readonly DsarSubjectRowSet[]
    readonly unavailable: readonly {
        readonly source: DsarExportSource
        readonly reason: string
    }[]
}

export type DsarOwnershipFacts = {
    readonly memberships: readonly {
        readonly organizationId: string
        readonly organizationName: string
        readonly role: string
    }[]
    /** Organizations where this user is the only `owner` member. */
    readonly soleOwnerOf: readonly string[]
}

export type DsarOpenReviewFacts = {
    readonly available: boolean
    readonly open: boolean
    readonly reason: string | null
}

export type EvidenceBundleListInput = {
    readonly limit: number
    readonly beforeId?: string
}

export type EvidenceBundleListPage = {
    readonly rows: readonly ComplianceEvidenceBundleRow[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type DsarListInput = {
    readonly limit: number
    readonly beforeId?: string
    readonly status?: 'completed' | 'refused' | 'failed'
    readonly kind?: 'export' | 'erasure'
}

export type DsarListPage = {
    readonly rows: readonly DsarRequestRow[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type ComplianceRepositoryShape = {
    readonly insertBundle: (
        row: NewComplianceEvidenceBundleRow
    ) => Effect.Effect<ComplianceEvidenceBundleRow, StorageFailure>

    readonly listBundles: (
        input: EvidenceBundleListInput
    ) => Effect.Effect<EvidenceBundleListPage, StorageFailure>

    readonly getBundle: (
        id: string
    ) => Effect.Effect<ComplianceEvidenceBundleRow | null, StorageFailure>

    readonly insertDsar: (
        row: NewDsarRequestRow
    ) => Effect.Effect<DsarRequestRow, StorageFailure>

    readonly updateDsar: (
        id: string,
        patch: Partial<Omit<NewDsarRequestRow, 'id'>>
    ) => Effect.Effect<DsarRequestRow | null, StorageFailure>

    readonly listDsar: (
        input: DsarListInput
    ) => Effect.Effect<DsarListPage, StorageFailure>

    readonly getDsar: (
        id: string
    ) => Effect.Effect<DsarRequestRow | null, StorageFailure>

    /** COUNT(*) over the platform audit rows in a period, optionally by action/resource. */
    readonly countAuditEvents: (
        filter: AuditCountFilter
    ) => Effect.Effect<EvidenceSourceResult<{ readonly count: number }>, StorageFailure>

    /** Per-action counts in the period, newest vocabulary included without a map update. */
    readonly countAuditEventsByAction: (
        filter: AuditCountFilter
    ) => Effect.Effect<
        EvidenceSourceResult<readonly AuditActionCount[]>,
        StorageFailure
    >

    /**
     * Walk the newest audit window and its checkpoints with the SAME verifier
     * the audit screen uses. Reusing it is what makes "the chain verifies" mean
     * one thing across the product.
     */
    readonly auditChainVerification: (
        limit: number
    ) => Effect.Effect<EvidenceSourceResult<AuditChainEvidence>, StorageFailure>

    /** Retention policies (0137). */
    readonly retentionPolicies: () => Effect.Effect<
        EvidenceSourceResult<readonly RetentionPolicyFact[]>,
        StorageFailure
    >

    /** Retention enforcement ledger (0137), grouped by scope and status. */
    readonly retentionRuns: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        EvidenceSourceResult<readonly RetentionRunFact[]>,
        StorageFailure
    >

    /** Legal holds (0137). A DSAR erasure reads them for one actor. */
    readonly legalHolds: (input: {
        readonly activeOnly: boolean
        readonly actorUserId?: string
    }) => Effect.Effect<
        EvidenceSourceResult<readonly LegalHoldFact[]>,
        StorageFailure
    >

    /**
     * Access-review outcomes (0138) plus live authz grant counts.
     *
     * Identity owns the access-review tables and answers the outcome summary;
     * the authz grant counts come from identity's governance internal contract.
     */
    readonly accessReviewSummary: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        EvidenceSourceResult<AccessReviewSummaryFacts>,
        StorageFailure
    >

    /** Counts over this feature's own DSAR log; always available. */
    readonly dsarSummary: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<EvidenceSourceResult<DsarSummaryFacts>, StorageFailure>

    /** The newest audit boundary, for the exporter manifest selector. */
    readonly exportManifest: (
        limit: number
    ) => Effect.Effect<EvidenceSourceResult<ExportManifestFacts>, StorageFailure>

    /** Reads the subject's rows from their owning services; see `DsarSubjectReadPort`. */
    readonly readDsarSubject: (subject: {
        readonly userId: string | null
        readonly email: string
    }) => Effect.Effect<DsarSubjectRead, StorageFailure>

    /** Membership roles and sole-ownership, for the erasure guard. */
    readonly dsarOwnership: (
        userId: string
    ) => Effect.Effect<DsarOwnershipFacts, StorageFailure>

    /** Whether an open access review names the subject; unreadable is NOT "closed". */
    readonly dsarOpenReview: (
        userId: string
    ) => Effect.Effect<DsarOpenReviewFacts, StorageFailure>
}

const MAX_LIST = 200
const MAX_CHAIN = 5_000
const MAX_DSAR_ROWS = 500

type DateLike = Date | string

type ContractBundleRow = {
    readonly id: string
    readonly organizationId: string | null
    readonly generatedBy: string
    readonly generatedAt: DateLike
    readonly periodFrom: DateLike
    readonly periodTo: DateLike
    readonly schemaVersion: string
    readonly controlMapVersion: string
    readonly payload: Record<string, unknown>
    readonly payloadHash: string
    readonly signature: string
    readonly signatureAlgorithm: ComplianceSignatureAlgorithm
    readonly signingKeyId: string | null
    readonly summary: ComplianceBundleSummary
    readonly caveats: readonly string[]
    readonly createdAt: DateLike
}

type ContractDsarSource = {
    readonly source: string
    readonly status: 'collected' | 'unavailable'
    readonly reason?: string
}

type ContractDsarRow = {
    readonly id: string
    readonly organizationId: string | null
    readonly subjectUserId: string | null
    readonly subjectEmail: string
    readonly kind: 'export' | 'erasure'
    readonly status: 'completed' | 'refused' | 'failed'
    readonly requestedBy: string
    readonly reason: string | null
    readonly refusalCode: DsarRefusalCodeRecord | null
    readonly refusalReason: string | null
    readonly sources: readonly ContractDsarSource[]
    readonly artifact: Record<string, unknown> | null
    readonly artifactHash: string | null
    readonly completedAt: DateLike | null
    readonly createdAt: DateLike
    readonly updatedAt: DateLike
}

type ContractPolicyRow = {
    readonly id: string
    readonly scope: string
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedBy: string | null
    readonly createdAt: DateLike
    readonly updatedAt: DateLike
}

type ContractLegalHoldRow = {
    readonly id: string
    readonly scope: string
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly windowFrom: DateLike | null
    readonly windowTo: DateLike | null
    readonly reason: string
    readonly createdBy: string
    readonly releasedBy: string | null
    readonly releasedAt: DateLike | null
    readonly createdAt: DateLike
}

type ContractRunRow = {
    readonly id: number
    readonly scope: string
    readonly trigger: string
    readonly status: string
    readonly cutoff: DateLike | null
    readonly eligible: number | null
    readonly deleted: number | null
    readonly blockedByHold: number | null
    readonly checkpointId: number | null
    readonly error: string | null
    readonly startedAt: DateLike
    readonly finishedAt: DateLike | null
}

const asDate = (value: DateLike): Date =>
    value instanceof Date ? value : new Date(value)

function capped(limit: number, max: number): number {
    if (!Number.isFinite(limit)) return 1
    return Math.min(max, Math.max(1, Math.trunc(limit)))
}

function isoOf(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function toBundleRow(row: ContractBundleRow): ComplianceEvidenceBundleRow {
    return {
        id: row.id,
        organizationId: row.organizationId,
        generatedBy: row.generatedBy,
        generatedAt: asDate(row.generatedAt),
        periodFrom: asDate(row.periodFrom),
        periodTo: asDate(row.periodTo),
        schemaVersion: row.schemaVersion,
        controlMapVersion: row.controlMapVersion,
        payload: { ...row.payload },
        payloadHash: row.payloadHash,
        signature: row.signature,
        signatureAlgorithm: row.signatureAlgorithm,
        signingKeyId: row.signingKeyId,
        summary: { ...row.summary },
        caveats: [...row.caveats],
        createdAt: asDate(row.createdAt),
    }
}

function toDsarSources(
    sources: readonly ContractDsarSource[]
): DsarSourceRecord[] {
    return sources.map((source) => ({
        source: source.source,
        status: source.status,
        ...(source.reason === undefined ? {} : { reason: source.reason }),
    }))
}

function toDsarRow(row: ContractDsarRow): DsarRequestRow {
    return {
        id: row.id,
        organizationId: row.organizationId,
        subjectUserId: row.subjectUserId,
        subjectEmail: row.subjectEmail,
        kind: row.kind,
        status: row.status,
        requestedBy: row.requestedBy,
        reason: row.reason,
        refusalCode: row.refusalCode,
        refusalReason: row.refusalReason,
        sources: toDsarSources(row.sources),
        artifact: row.artifact === null ? null : { ...row.artifact },
        artifactHash: row.artifactHash,
        completedAt: row.completedAt === null ? null : asDate(row.completedAt),
        createdAt: asDate(row.createdAt),
        updatedAt: asDate(row.updatedAt),
    }
}

function toLegalHoldFact(row: ContractLegalHoldRow): LegalHoldFact {
    return {
        id: row.id,
        scope: row.scope,
        actorUserId: row.actorUserId,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        projectId: row.projectId,
        windowFrom: isoOf(row.windowFrom),
        windowTo: isoOf(row.windowTo),
        reason: row.reason,
        createdBy: row.createdBy,
        createdAt: isoOf(row.createdAt),
    }
}

class ComplianceRepositoryImpl implements ComplianceRepositoryShape {
    insertBundle(
        row: NewComplianceEvidenceBundleRow
    ): ReturnType<ComplianceRepositoryShape['insertBundle']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const written = yield* client.insertComplianceEvidenceBundle({
                    ...(row.id === undefined ? {} : { id: row.id }),
                    ...(row.organizationId === undefined
                        ? {}
                        : { organizationId: row.organizationId }),
                    generatedBy: row.generatedBy,
                    ...(row.generatedAt === undefined
                        ? {}
                        : { generatedAt: row.generatedAt }),
                    periodFrom: row.periodFrom,
                    periodTo: row.periodTo,
                    schemaVersion: row.schemaVersion,
                    controlMapVersion: row.controlMapVersion,
                    payload: row.payload,
                    payloadHash: row.payloadHash,
                    signature: row.signature,
                    signatureAlgorithm: row.signatureAlgorithm,
                    ...(row.signingKeyId === undefined
                        ? {}
                        : { signingKeyId: row.signingKeyId }),
                    summary: row.summary,
                    ...(row.caveats === undefined
                        ? {}
                        : { caveats: [...row.caveats] }),
                    ...(row.createdAt === undefined
                        ? {}
                        : { createdAt: row.createdAt }),
                })
                return toBundleRow(written)
            })
        )
    }

    listBundles(
        input: EvidenceBundleListInput
    ): ReturnType<ComplianceRepositoryShape['listBundles']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const page = yield* client.listComplianceEvidenceBundles({
                    limit: capped(input.limit, MAX_LIST),
                    ...(input.beforeId === undefined
                        ? {}
                        : { beforeId: input.beforeId }),
                })
                return {
                    rows: page.rows.map(toBundleRow),
                    hasMore: page.hasMore,
                    nextCursor: page.nextCursor,
                }
            })
        )
    }

    getBundle(id: string): ReturnType<ComplianceRepositoryShape['getBundle']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.getComplianceEvidenceBundle({ id })
                return row === null ? null : toBundleRow(row)
            })
        )
    }

    insertDsar(
        row: NewDsarRequestRow
    ): ReturnType<ComplianceRepositoryShape['insertDsar']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const written = yield* client.insertDsarRequest({
                    ...(row.id === undefined ? {} : { id: row.id }),
                    ...(row.organizationId === undefined
                        ? {}
                        : { organizationId: row.organizationId }),
                    ...(row.subjectUserId === undefined
                        ? {}
                        : { subjectUserId: row.subjectUserId }),
                    subjectEmail: row.subjectEmail,
                    kind: row.kind,
                    status: row.status,
                    requestedBy: row.requestedBy,
                    ...(row.reason === undefined ? {} : { reason: row.reason }),
                    ...(row.refusalCode === undefined
                        ? {}
                        : { refusalCode: row.refusalCode }),
                    ...(row.refusalReason === undefined
                        ? {}
                        : { refusalReason: row.refusalReason }),
                    ...(row.sources === undefined
                        ? {}
                        : { sources: toDsarSources(row.sources) }),
                    ...(row.artifact === undefined
                        ? {}
                        : { artifact: row.artifact }),
                    ...(row.artifactHash === undefined
                        ? {}
                        : { artifactHash: row.artifactHash }),
                    ...(row.completedAt === undefined
                        ? {}
                        : { completedAt: row.completedAt }),
                    ...(row.createdAt === undefined
                        ? {}
                        : { createdAt: row.createdAt }),
                    ...(row.updatedAt === undefined
                        ? {}
                        : { updatedAt: row.updatedAt }),
                })
                return toDsarRow(written)
            })
        )
    }

    updateDsar(
        id: string,
        patch: Partial<Omit<NewDsarRequestRow, 'id'>>
    ): ReturnType<ComplianceRepositoryShape['updateDsar']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const updated = yield* client.updateDsarRequest({
                    id,
                    patch: {
                        ...(patch.organizationId === undefined
                            ? {}
                            : { organizationId: patch.organizationId }),
                        ...(patch.subjectUserId === undefined
                            ? {}
                            : { subjectUserId: patch.subjectUserId }),
                        ...(patch.subjectEmail === undefined
                            ? {}
                            : { subjectEmail: patch.subjectEmail }),
                        ...(patch.kind === undefined
                            ? {}
                            : { kind: patch.kind }),
                        ...(patch.status === undefined
                            ? {}
                            : { status: patch.status }),
                        ...(patch.requestedBy === undefined
                            ? {}
                            : { requestedBy: patch.requestedBy }),
                        ...(patch.reason === undefined
                            ? {}
                            : { reason: patch.reason }),
                        ...(patch.refusalCode === undefined
                            ? {}
                            : { refusalCode: patch.refusalCode }),
                        ...(patch.refusalReason === undefined
                            ? {}
                            : { refusalReason: patch.refusalReason }),
                        ...(patch.sources === undefined
                            ? {}
                            : { sources: toDsarSources(patch.sources) }),
                        ...(patch.artifact === undefined
                            ? {}
                            : { artifact: patch.artifact }),
                        ...(patch.artifactHash === undefined
                            ? {}
                            : { artifactHash: patch.artifactHash }),
                        ...(patch.completedAt === undefined
                            ? {}
                            : { completedAt: patch.completedAt }),
                        ...(patch.createdAt === undefined
                            ? {}
                            : { createdAt: patch.createdAt }),
                        ...(patch.updatedAt === undefined
                            ? {}
                            : { updatedAt: patch.updatedAt }),
                    },
                })
                return updated === null ? null : toDsarRow(updated)
            })
        )
    }

    listDsar(
        input: DsarListInput
    ): ReturnType<ComplianceRepositoryShape['listDsar']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const page = yield* client.listDsarRequests({
                    limit: capped(input.limit, MAX_LIST),
                    ...(input.beforeId === undefined
                        ? {}
                        : { beforeId: input.beforeId }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    ...(input.kind === undefined ? {} : { kind: input.kind }),
                })
                return {
                    rows: page.rows.map(toDsarRow),
                    hasMore: page.hasMore,
                    nextCursor: page.nextCursor,
                }
            })
        )
    }

    getDsar(id: string): ReturnType<ComplianceRepositoryShape['getDsar']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.getDsarRequest({ id })
                return row === null ? null : toDsarRow(row)
            })
        )
    }

    countAuditEvents(
        filter: AuditCountFilter
    ): ReturnType<ComplianceRepositoryShape['countAuditEvents']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const result = yield* client.countPlatformAuditEvents({
                    from: filter.from,
                    to: filter.to,
                    ...(filter.action === undefined
                        ? {}
                        : { action: filter.action }),
                    ...(filter.resourceType === undefined
                        ? {}
                        : { resourceType: filter.resourceType }),
                })
                return {
                    available: true as const,
                    value: { count: result.count },
                }
            })
        )
    }

    countAuditEventsByAction(
        filter: AuditCountFilter
    ): ReturnType<ComplianceRepositoryShape['countAuditEventsByAction']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const result = yield* client.countPlatformAuditEventsByAction({
                    from: filter.from,
                    to: filter.to,
                    ...(filter.action === undefined
                        ? {}
                        : { action: filter.action }),
                    ...(filter.resourceType === undefined
                        ? {}
                        : { resourceType: filter.resourceType }),
                })
                return {
                    available: true as const,
                    value: result.actions.map((row) => ({
                        action: row.action,
                        count: row.count,
                    })),
                }
            })
        )
    }

    auditChainVerification(
        limit: number
    ): ReturnType<ComplianceRepositoryShape['auditChainVerification']> {
        return Effect.gen(function* () {
            const cappedLimit = capped(limit, MAX_CHAIN)
            const window = yield* callOrchestratorPlatform((client) =>
                client.windowPlatformAuditEvents({ limit: cappedLimit })
            )
            const checkpoints = yield* callOrchestratorPlatform((client) =>
                client.listPlatformAuditCheckpoints({ limit: cappedLimit })
            )
            const rows = window.rows.map((row) => ({
                id: row.id,
                occurredAt: asDate(row.occurredAt),
                actorUserId: row.actorUserId,
                actorLabel: row.actorLabel,
                action: row.action,
                resourceType: row.resourceType,
                resourceId: row.resourceId,
                projectId: row.projectId,
                serviceId: row.serviceId,
                summary: row.summary,
                metadata: row.metadata,
                ip: row.ip,
                userAgent: row.userAgent,
                prevHash: row.prevHash,
                hash: row.hash,
            }))
            const checkpointRows = checkpoints.rows.map((row) => ({
                id: row.id,
                createdAt: asDate(row.createdAt),
                cutoff: asDate(row.cutoff),
                lastPrunedId: row.lastPrunedId,
                lastPrunedHash: row.lastPrunedHash,
                prunedCount: row.prunedCount,
                checkpointHash: row.checkpointHash,
                previousCheckpointHash: row.previousCheckpointHash,
            }))
            const verification = verifyPlatformAuditChain(
                rows,
                window.predecessorHash,
                checkpointRows,
                checkpoints.hasOlder
            )
            const latestCheckpoint = checkpointRows[checkpointRows.length - 1]
            return {
                available: true as const,
                value: {
                    checked: verification.checked,
                    ok: verification.ok,
                    latestCheckpointHash:
                        latestCheckpoint?.checkpointHash ?? null,
                },
            }
        })
    }

    retentionPolicies(): ReturnType<
        ComplianceRepositoryShape['retentionPolicies']
    > {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { policies } = yield* client.listRetentionPolicies({})
                return {
                    available: true as const,
                    value: policies.map(
                        (row: ContractPolicyRow): RetentionPolicyFact => ({
                            scope: row.scope,
                            enabled: row.enabled,
                            retentionDays: row.retentionDays,
                            maxRows: row.maxRows,
                            updatedAt: isoOf(row.updatedAt),
                        })
                    ),
                }
            })
        )
    }

    retentionRuns(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['retentionRuns']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { runs } = yield* client.listRetentionRuns({
                    from: input.from,
                    to: input.to,
                    limit: 10_000,
                })
                const grouped = new Map<string, RetentionRunFact>()
                const rows = [...runs].sort(
                    (left: ContractRunRow, right: ContractRunRow) =>
                        left.scope.localeCompare(right.scope) ||
                        left.status.localeCompare(right.status)
                )
                for (const row of rows) {
                    const key = `${row.scope}\u0000${row.status}`
                    const previous = grouped.get(key)
                    const lastFinishedAt = isoOf(row.finishedAt)
                    grouped.set(key, {
                        scope: row.scope,
                        status: row.status,
                        runs: (previous?.runs ?? 0) + 1,
                        lastFinishedAt:
                            lastFinishedAt !== null &&
                            (previous?.lastFinishedAt === null ||
                                previous?.lastFinishedAt === undefined ||
                                lastFinishedAt > previous.lastFinishedAt)
                                ? lastFinishedAt
                                : (previous?.lastFinishedAt ?? null),
                    })
                }
                return {
                    available: true as const,
                    value: [...grouped.values()],
                }
            })
        )
    }

    legalHolds(input: {
        readonly activeOnly: boolean
        readonly actorUserId?: string
    }): ReturnType<ComplianceRepositoryShape['legalHolds']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { holds } = yield* client.listLegalHolds({
                    active: input.activeOnly,
                    ...(input.actorUserId === undefined
                        ? {}
                        : { actorUserId: input.actorUserId }),
                    limit: 501,
                })
                if (holds.length > 500) {
                    return {
                        available: false as const,
                        reason: 'More than 500 legal holds match; refusing to decide on an incomplete set.',
                    }
                }
                return {
                    available: true as const,
                    value: holds.map((row: ContractLegalHoldRow) =>
                        toLegalHoldFact(row)
                    ),
                }
            })
        )
    }

    accessReviewSummary(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['accessReviewSummary']> {
        return Effect.gen(function* () {
            const local = yield* callIdentityInternal((client) =>
                client.accessReviewSummary(input)
            )
            const grants = yield* callIdentityGovernance((client) =>
                client.authzGrantCounts({})
            )
            return {
                available: true as const,
                value: {
                    ...local,
                    activeRoleGrants: grants.activeAllow,
                    activeDenyGrants: grants.activeDeny,
                    limitations: [],
                },
            }
        })
    }

    dsarSummary(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['dsarSummary']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { rows } = yield* client.dsarRequestSummary({
                    from: input.from,
                    to: input.to,
                })
                const facts: {
                    exports: number
                    erasures: number
                    completed: number
                    refused: number
                    failed: number
                    refusalsByCode: Record<string, number>
                } = {
                    exports: 0,
                    erasures: 0,
                    completed: 0,
                    refused: 0,
                    failed: 0,
                    refusalsByCode: {},
                }
                for (const row of rows) {
                    if (row.kind === 'export') facts.exports += row.count
                    if (row.kind === 'erasure') facts.erasures += row.count
                    if (row.status === 'completed') facts.completed += row.count
                    if (row.status === 'refused') facts.refused += row.count
                    if (row.status === 'failed') facts.failed += row.count
                    if (row.refusalCode !== null) {
                        facts.refusalsByCode[row.refusalCode] =
                            (facts.refusalsByCode[row.refusalCode] ?? 0) +
                            row.count
                    }
                }
                return { available: true as const, value: facts }
            })
        )
    }

    exportManifest(
        limit: number
    ): ReturnType<ComplianceRepositoryShape['exportManifest']> {
        return Effect.gen(function* () {
            const cappedLimit = capped(limit, MAX_CHAIN)
            const stats = yield* callOrchestratorPlatform((client) =>
                client.getPlatformAuditStats({})
            )
            return {
                available: true as const,
                value: {
                    format: 'platform-audit/v1' as const,
                    rowCount: stats.eventCount,
                    boundary:
                        stats.newest === null
                            ? null
                            : {
                                  id: stats.newest.id,
                                  occurredAt: asDate(
                                      stats.newest.occurredAt
                                  ).toISOString(),
                                  hash: stats.newest.hash,
                              },
                    limit: cappedLimit,
                },
            }
        })
    }

    readDsarSubject(subject: {
        readonly userId: string | null
        readonly email: string
    }): ReturnType<ComplianceRepositoryShape['readDsarSubject']> {
        return Effect.gen(function* () {
            const reads: DsarSubjectRowSet[] = []
            const unavailable: {
                source: DsarExportSource
                reason: string
            }[] = []

            // Identity-owned sources are not read directly by the BFF. The
            // identity client answers the subject's identity rows below; these
            // sources still admit they were not collected here.
            for (const source of [
                'account',
                'sessions',
                'api-keys',
                'notifications',
            ] as const) {
                unavailable.push({
                    source,
                    reason: 'Identity-owned data; the BFF does not read it directly. Phase B wires the identity DSAR read client.',
                })
            }

            const userId = subject.userId
            if (userId === null) {
                for (const source of [
                    'memberships',
                    'role-grants',
                    'access-reviews',
                    'platform-audit',
                    'auth-audit',
                ] as const) {
                    unavailable.push({
                        source,
                        reason: `No user id was resolved for ${subject.email}, so user-linked rows could not be read.`,
                    })
                }
                return { reads, unavailable }
            }

            const identity = yield* callIdentityGovernance((client) =>
                client.dsarIdentityRead({ userId, limit: MAX_DSAR_ROWS })
            )

            reads.push({
                source: 'memberships',
                rows: identity.memberships.map((row) => ({
                    organizationId: row.organizationId,
                    organizationName: row.organizationName,
                    role: row.role,
                    joinedAt: isoOf(row.joinedAt),
                })),
            })

            reads.push({
                source: 'role-grants',
                rows: identity.grants.map((row) => ({
                    id: row.id,
                    effect: row.effect,
                    roleId: row.roleId,
                    roleName: row.roleName,
                    permissions: row.permissions,
                    scopeType: row.scopeType,
                    scopeId: row.scopeId,
                    source: row.source,
                    grantedBy: row.grantedBy,
                    createdAt: isoOf(row.createdAt),
                    expiresAt: isoOf(row.expiresAt),
                    revokedAt: isoOf(row.revokedAt),
                })),
            })

            const platformPage = yield* callOrchestratorPlatform((client) =>
                client.listPlatformAuditEvents({
                    actorUserId: userId,
                    limit: MAX_DSAR_ROWS,
                })
            )
            const platformRows = platformPage.rows
            if (platformRows.length === MAX_DSAR_ROWS) {
                unavailable.push({
                    source: 'platform-audit',
                    reason: `The platform audit trail has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                })
            }
            reads.push({
                source: 'platform-audit',
                rows: platformRows.map((row) => ({
                    id: row.id,
                    occurredAt: isoOf(row.occurredAt),
                    action: row.action,
                    resourceType: row.resourceType,
                    resourceId: row.resourceId,
                    summary: row.summary,
                    metadata: row.metadata,
                    ip: row.ip,
                    userAgent: row.userAgent,
                })),
            })

            if (identity.authAuditTruncated) {
                unavailable.push({
                    source: 'auth-audit',
                    reason: `The auth audit trail has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                })
            }
            reads.push({
                source: 'auth-audit',
                rows: identity.authAuditRows.map((row) => ({
                    id: row.id,
                    action: row.action,
                    actorId: row.actorId,
                    targetId: row.targetId,
                    ip: row.ip,
                    userAgent: row.userAgent,
                    detail: row.detail,
                    createdAt: isoOf(row.createdAt),
                })),
            })

            // Access-review rows are owned by identity and read through its
            // peer-only store contract.
            const reviewSource = yield* callIdentityInternal((client) =>
                client.accessReviewSubjectRows({
                    userId,
                    limit: MAX_DSAR_ROWS,
                })
            )
            if (reviewSource.rows.length === MAX_DSAR_ROWS) {
                unavailable.push({
                    source: 'access-reviews',
                    reason: `The access-review history has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                })
            }
            reads.push({
                source: 'access-reviews',
                rows: reviewSource.rows.map((row) => ({ ...row })),
            })

            return { reads, unavailable }
        })
    }

    dsarOwnership(
        userId: string
    ): ReturnType<ComplianceRepositoryShape['dsarOwnership']> {
        return callIdentityGovernance((client) =>
            Effect.gen(function* () {
                const ownership = yield* client.dsarIdentityOwnership({
                    userId,
                })
                return {
                    memberships: ownership.memberships,
                    soleOwnerOf: ownership.soleOwnerOf,
                }
            })
        )
    }

    dsarOpenReview(
        userId: string
    ): ReturnType<ComplianceRepositoryShape['dsarOpenReview']> {
        return callIdentityInternal((client) =>
            client.accessReviewOpen({ userId })
        ).pipe(
            Effect.map((result) => ({
                available: true as const,
                open: result.open,
                reason: null,
            }))
        )
    }
}

export class ComplianceRepository extends Context.Service<
    ComplianceRepository,
    ComplianceRepositoryShape
>()('bff/ComplianceRepository') {
    static readonly live = ComplianceRepositoryImpl
}
