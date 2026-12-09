import { Context, Effect, Option } from 'effect'

import type {
    ComplianceEvidenceBundleRow,
    DsarRequestRow,
    DsarSourceRecord,
} from '@deployer/nest-schema/global/platform/compliance'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { ComplianceInvalidPeriodError } from '../compliance.invalid-period.error'
import {
    buildComplianceBundle,
    canonicalJson,
    COMPLIANCE_ATTESTATION_LABEL,
    sha256Hex,
    signComplianceBundle,
    verifyComplianceBundle,
    type ComplianceBundleSummary,
    type ComplianceSignatureAlgorithm,
    type ComplianceVerification,
    type ResolvedControlEvidence,
} from '../domain/compliance.bundle'
import {
    bindControlPeriod,
    controlsForBundle,
    type ControlDefinition,
    type EvidenceSelector,
} from '../domain/compliance.controls'
import {
    decideDsarErasure,
    DSAR_EXPORT_SOURCES,
    planDsarExport,
    planErasureRedactions,
    type DsarErasureDecision,
    type DsarExportPlan,
    type DsarExportSourceStatus,
    type DsarRefusalCode,
    type ErasureRedactionPlan,
} from '../domain/compliance.dsar'
import {
    ComplianceRepository,
    type DsarSubjectRead,
} from '../repositories/compliance.repository'

import { AuditRecorderPort } from './compliance.audit-recorder.port'
import { DsarSubjectReadPort } from './compliance.dsar-read.port'
import { DsarErasurePort } from './compliance.erasure.port'

/**
 * The compliance evidence + DSAR service (`B07`).
 *
 * ── WHAT IT COMPOSES ────────────────────────────────────────────────────────
 * `ComplianceRepository` for every read/write, `AuditRecorderPort` for one
 * semantic audit row per operation, `DsarSubjectReadPort` for the export's
 * subject rows, and (optionally) `DsarErasurePort` for an allowed erasure.
 * There is no SQL and no HTTP in this file: the document format lives in
 * `domain/compliance.bundle.ts`, the refusal order in
 * `domain/compliance.dsar.ts`.
 *
 * ── WHY THE SIGNING KEY IS AN ENVIRONMENT VARIABLE ──────────────────────────
 * `COMPLIANCE_EVIDENCE_SIGNING_KEY` is read at call time, not boot: rotating or
 * introducing the key must not require a restart, and an unset key is a
 * DEGRADED mode (unkeyed SHA-256, with a caveat in the signed payload) rather
 * than a hard failure. A secret manager can inject it later.
 *
 * ── WHY EVERY RETURNED BUNDLE REPEATS THE LABEL ─────────────────────────────
 * The payload carries `attestation`, but a caller that only reads the list row
 * must not have to open the payload to learn the document is self-attestation.
 * {@link StoredComplianceBundle.attestation} is the same constant, beside the
 * signature, so a UI cannot render it as a certification by accident.
 */

/** The signing key's environment variable. Documented here and in the report for Phase B. */
export const COMPLIANCE_SIGNING_KEY_ENV = 'COMPLIANCE_EVIDENCE_SIGNING_KEY'

export const DSAR_EXPORT_ARTIFACT_VERSION = 'dsar-export/v1'
export const DSAR_ERASURE_ARTIFACT_VERSION = 'dsar-erasure/v1'

export type GenerateEvidenceBundleInput = {
    /** Null/omitted means a platform-wide bundle. */
    readonly organizationId?: string | null
    readonly from: Date | string
    readonly to: Date | string
    readonly generatedBy: string
}

export type StoredComplianceBundle = {
    readonly id: string
    readonly organizationId: string | null
    readonly generatedBy: string
    readonly generatedAt: string
    readonly periodFrom: string
    readonly periodTo: string
    readonly schemaVersion: string
    readonly controlMapVersion: string
    /** Always `self-attestation-not-a-certification`; never an audit opinion. */
    readonly attestation: typeof COMPLIANCE_ATTESTATION_LABEL
    readonly payload: Readonly<Record<string, unknown>>
    readonly payloadHash: string
    readonly signature: string
    readonly signatureAlgorithm: ComplianceSignatureAlgorithm
    readonly signingKeyId: string | null
    readonly summary: ComplianceBundleSummary
    readonly caveats: readonly string[]
    readonly createdAt: string
}

export type EvidenceBundleResult = {
    readonly bundle: StoredComplianceBundle
    readonly verification: ComplianceVerification
}

export type ComplianceEvidencePageView = {
    readonly items: readonly StoredComplianceBundle[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type DsarPageView = {
    readonly items: readonly DsarRequestView[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type EvidenceBundleListInput = {
    readonly limit: number
    readonly beforeId?: string
}

export type DsarListInput = {
    readonly limit: number
    readonly beforeId?: string
    readonly status?: 'completed' | 'refused' | 'failed'
    readonly kind?: 'export' | 'erasure'
}

export type ExportDsarInput = {
    readonly organizationId?: string | null
    readonly subjectUserId?: string | null
    readonly subjectEmail: string
    readonly requestedBy: string
}

export type DsarRequestView = {
    readonly id: string
    readonly organizationId: string | null
    readonly subjectUserId: string | null
    readonly subjectEmail: string
    readonly kind: 'export' | 'erasure'
    readonly status: 'completed' | 'refused' | 'failed'
    readonly requestedBy: string
    readonly reason: string | null
    readonly refusalCode: DsarRefusalCode | null
    readonly refusalReason: string | null
    readonly sources: readonly DsarSourceRecord[]
    readonly artifact: Readonly<Record<string, unknown>> | null
    readonly artifactHash: string | null
    readonly completedAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type DsarExportResult = {
    readonly request: DsarRequestView
    readonly plan: DsarExportPlan
}

export type RequestDsarErasureInput = {
    readonly organizationId?: string | null
    readonly subjectUserId: string | null
    readonly subjectEmail: string
    readonly requestedBy: string
    /** The operator says they are the subject; also derived from ids. */
    readonly isSelf: boolean
    readonly reason?: string | null
}

export type DsarErasureResult = {
    readonly request: DsarRequestView
    /** Null when the request could not be DECIDED (a guard was unreadable). */
    readonly decision: DsarErasureDecision | null
    readonly redactions: ErasureRedactionPlan | null
}

export type ComplianceServiceShape = {
    readonly generateEvidenceBundle: (
        input: GenerateEvidenceBundleInput
    ) => Effect.Effect<
        EvidenceBundleResult,
        ComplianceInvalidPeriodError | StorageFailure,
        ComplianceRepository | AuditRecorderPort | DatabasePort
    >

    readonly listEvidenceBundles: (
        input: EvidenceBundleListInput
    ) => Effect.Effect<
        ComplianceEvidencePageView,
        StorageFailure,
        ComplianceRepository | DatabasePort
    >

    readonly getEvidenceBundle: (
        id: string
    ) => Effect.Effect<
        StoredComplianceBundle | null,
        StorageFailure,
        ComplianceRepository | DatabasePort
    >

    readonly verifyEvidenceBundle: (
        id: string
    ) => Effect.Effect<
        EvidenceBundleResult | null,
        StorageFailure,
        ComplianceRepository | DatabasePort
    >

    readonly exportDsar: (
        input: ExportDsarInput
    ) => Effect.Effect<
        DsarExportResult,
        StorageFailure,
        | ComplianceRepository
        | DsarSubjectReadPort
        | AuditRecorderPort
        | DatabasePort
    >

    readonly requestDsarErasure: (
        input: RequestDsarErasureInput
    ) => Effect.Effect<
        DsarErasureResult,
        StorageFailure,
        ComplianceRepository | AuditRecorderPort | DatabasePort
    >

    readonly listDsarRequests: (
        input: DsarListInput
    ) => Effect.Effect<
        DsarPageView,
        StorageFailure,
        ComplianceRepository | DatabasePort
    >

    readonly getDsarRequest: (
        id: string
    ) => Effect.Effect<
        DsarRequestView | null,
        StorageFailure,
        ComplianceRepository | DatabasePort
    >
}

function parseDate(value: Date | string): Date | null {
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    try {
        return JSON.stringify(error)
    } catch {
        return String(error)
    }
}

/** Read the optional HMAC key. A blank value is absent, not an empty key. */
export function readComplianceSigningKey(
    env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
    const value = env[COMPLIANCE_SIGNING_KEY_ENV]
    if (value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function periodFromInput(
    from: Date | string,
    to: Date | string
): Effect.Effect<
    { readonly from: Date; readonly to: Date },
    ComplianceInvalidPeriodError
> {
    const parsedFrom = parseDate(from)
    const parsedTo = parseDate(to)
    if (parsedFrom === null || parsedTo === null) {
        return Effect.fail(
            new ComplianceInvalidPeriodError({
                reason: 'The evidence period needs valid ISO instants for from and to.',
            })
        )
    }
    if (parsedFrom.getTime() > parsedTo.getTime()) {
        return Effect.fail(
            new ComplianceInvalidPeriodError({
                reason: 'The evidence period starts after it ends.',
            })
        )
    }
    return Effect.succeed({ from: parsedFrom, to: parsedTo })
}

/** Turn a stored row into the API-facing bundle, repeating the attestation label. */
export function toComplianceBundleView(
    row: ComplianceEvidenceBundleRow
): StoredComplianceBundle {
    return {
        id: row.id,
        organizationId: row.organizationId,
        generatedBy: row.generatedBy,
        generatedAt: row.generatedAt.toISOString(),
        periodFrom: row.periodFrom.toISOString(),
        periodTo: row.periodTo.toISOString(),
        schemaVersion: row.schemaVersion,
        controlMapVersion: row.controlMapVersion,
        attestation: COMPLIANCE_ATTESTATION_LABEL,
        payload: row.payload,
        payloadHash: row.payloadHash,
        signature: row.signature,
        signatureAlgorithm: row.signatureAlgorithm,
        signingKeyId: row.signingKeyId,
        summary: row.summary,
        caveats: row.caveats,
        createdAt: row.createdAt.toISOString(),
    }
}

export function toDsarRequestView(row: DsarRequestRow): DsarRequestView {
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
        sources: row.sources,
        artifact: row.artifact,
        artifactHash: row.artifactHash,
        completedAt:
            row.completedAt === null ? null : row.completedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function envelopeOf(row: ComplianceEvidenceBundleRow) {
    return {
        payload: row.payload,
        payloadHash: row.payloadHash,
        signature: row.signature,
        signatureAlgorithm: row.signatureAlgorithm,
        signingKeyId: row.signingKeyId,
    }
}

class ComplianceServiceImpl implements ComplianceServiceShape {
    /**
     * Resolve ONE selector. This is the only place a descriptor becomes a
     * query, and every branch reports `available: false` instead of throwing
     * when another domain's table is not present yet.
     */
    private resolveSelector(
        selector: EvidenceSelector,
        observedAt: string
    ): Effect.Effect<
        ResolvedControlEvidence,
        StorageFailure,
        ComplianceRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            switch (selector.kind) {
                case 'audit-count': {
                    const result = yield* repository.countAuditEvents({
                        from: new Date(selector.from),
                        to: new Date(selector.to),
                        ...(selector.action === undefined
                            ? {}
                            : { action: selector.action }),
                        ...(selector.resourceType === undefined
                            ? {}
                            : { resourceType: selector.resourceType }),
                    })
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? {
                                  available: true,
                                  action: selector.action ?? null,
                                  resourceType: selector.resourceType ?? null,
                                  from: selector.from,
                                  to: selector.to,
                                  count: result.value.count,
                              }
                            : {
                                  available: false,
                                  reason: result.reason,
                                  action: selector.action ?? null,
                                  resourceType: selector.resourceType ?? null,
                                  from: selector.from,
                                  to: selector.to,
                              },
                    }
                }
                case 'audit-chain-verification': {
                    const result = yield* repository.auditChainVerification(
                        selector.limit
                    )
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? { available: true, ...result.value }
                            : { available: false, reason: result.reason },
                    }
                }
                case 'retention-policy': {
                    const result = yield* repository.retentionPolicies()
                    if (!result.available) {
                        return {
                            selector,
                            observedAt,
                            available: false,
                            facts: {
                                available: false,
                                reason: result.reason,
                                scope: selector.scope,
                            },
                        }
                    }
                    const policy = result.value.find(
                        (entry) => entry.scope === selector.scope
                    )
                    return {
                        selector,
                        observedAt,
                        available: policy !== undefined,
                        facts:
                            policy === undefined
                                ? {
                                      available: false,
                                      reason: `No retention policy row exists for scope ${selector.scope}.`,
                                      scope: selector.scope,
                                  }
                                : { available: true, ...policy },
                    }
                }
                case 'retention-runs': {
                    const result = yield* repository.retentionRuns({
                        from: new Date(selector.from),
                        to: new Date(selector.to),
                    })
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? {
                                  available: true,
                                  from: selector.from,
                                  to: selector.to,
                                  runs: result.value,
                              }
                            : {
                                  available: false,
                                  reason: result.reason,
                                  from: selector.from,
                                  to: selector.to,
                              },
                    }
                }
                case 'legal-holds': {
                    const result = yield* repository.legalHolds({
                        activeOnly: selector.activeOnly,
                    })
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? {
                                  available: true,
                                  activeOnly: selector.activeOnly,
                                  holds: result.value,
                              }
                            : {
                                  available: false,
                                  reason: result.reason,
                                  activeOnly: selector.activeOnly,
                              },
                    }
                }
                case 'access-review-summary': {
                    const result = yield* repository.accessReviewSummary({
                        from: new Date(selector.from),
                        to: new Date(selector.to),
                    })
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        complete:
                            result.available &&
                            result.value.limitations.length === 0,
                        facts: result.available
                            ? {
                                  available: true,
                                  from: selector.from,
                                  to: selector.to,
                                  ...result.value,
                              }
                            : {
                                  available: false,
                                  reason: result.reason,
                                  from: selector.from,
                                  to: selector.to,
                              },
                    }
                }
                case 'dsar-summary': {
                    const result = yield* repository.dsarSummary({
                        from: new Date(selector.from),
                        to: new Date(selector.to),
                    })
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? {
                                  available: true,
                                  from: selector.from,
                                  to: selector.to,
                                  ...result.value,
                              }
                            : {
                                  available: false,
                                  reason: result.reason,
                                  from: selector.from,
                                  to: selector.to,
                              },
                    }
                }
                case 'export-manifest': {
                    const result = yield* repository.exportManifest(
                        selector.limit
                    )
                    return {
                        selector,
                        observedAt,
                        available: result.available,
                        facts: result.available
                            ? { available: true, ...result.value }
                            : { available: false, reason: result.reason },
                    }
                }
                default: {
                    const unreachable: never = selector
                    return unreachable
                }
            }
        })
    }

    generateEvidenceBundle(
        input: GenerateEvidenceBundleInput
    ): ReturnType<ComplianceServiceShape['generateEvidenceBundle']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ComplianceRepository
            const recorder = yield* AuditRecorderPort

            const parsed = yield* periodFromInput(input.from, input.to)
            const now = new Date()
            if (parsed.to.getTime() > now.getTime()) {
                return yield* new ComplianceInvalidPeriodError({
                    reason: 'The evidence period ends in the future; generatedAt must not precede period.to.',
                })
            }
            const period = {
                from: parsed.from.toISOString(),
                to: parsed.to.toISOString(),
            }
            const observedAt = now.toISOString()
            const key = readComplianceSigningKey()
            const organizationId = input.organizationId ?? null

            const definitions: readonly ControlDefinition[] =
                controlsForBundle().map((control) =>
                    bindControlPeriod(control, period.from, period.to)
                )

            const groups: {
                readonly control: ControlDefinition
                readonly evidence: readonly ResolvedControlEvidence[]
            }[] = []
            for (const control of definitions) {
                const evidence = yield* Effect.forEach(
                    control.evidence,
                    (selector) => this.resolveSelector(selector, observedAt),
                    { concurrency: 4 }
                )
                groups.push({ control, evidence })
            }

            const caveats =
                organizationId === null
                    ? []
                    : [
                          'This bundle names an organization, but the audit trail has no organization column: the aggregates are platform-wide.',
                      ]

            const built = buildComplianceBundle({
                generatedAt: now,
                period,
                organizationId,
                controls: groups,
                chain: chainOf(groups),
                keyed: key !== null,
                caveats,
            })
            const signature = signComplianceBundle(built.payload, key)
            const stored = yield* repository.insertBundle({
                organizationId,
                generatedBy: input.generatedBy,
                generatedAt: now,
                periodFrom: parsed.from,
                periodTo: parsed.to,
                schemaVersion: built.payload.schemaVersion,
                controlMapVersion: built.payload.controlMapVersion,
                payload: built.payload,
                payloadHash: built.payloadHash,
                signature: signature.signature,
                signatureAlgorithm: signature.algorithm,
                signingKeyId: signature.keyId,
                summary: built.summary,
                caveats: built.caveats,
            })

            yield* recorder.record({
                actorUserId: input.generatedBy,
                actorLabel: input.generatedBy,
                action: 'evidence-bundle-generated',
                resourceType: 'compliance-evidence-bundle',
                resourceId: stored.id,
                summary: `Generated ${built.payload.schemaVersion} evidence bundle for ${period.from} to ${period.to} (${String(built.summary.controlsTotal)} controls, ${String(built.summary.controlsNotEvidenced)} not evidenced).`,
                metadata: {
                    changedKeys: ['controls', 'payloadHash', 'signature'],
                },
            })

            return {
                bundle: toComplianceBundleView(stored),
                verification: verifyComplianceBundle(envelopeOf(stored), {
                    key,
                    now: new Date(),
                }),
            }
        })
    }

    listEvidenceBundles(
        input: EvidenceBundleListInput
    ): ReturnType<ComplianceServiceShape['listEvidenceBundles']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const page = yield* repository.listBundles(input)
            return {
                items: page.rows.map(toComplianceBundleView),
                hasMore: page.hasMore,
                nextCursor: page.nextCursor,
            }
        })
    }

    getEvidenceBundle(
        id: string
    ): ReturnType<ComplianceServiceShape['getEvidenceBundle']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const row = yield* repository.getBundle(id)
            return row === null ? null : toComplianceBundleView(row)
        })
    }

    verifyEvidenceBundle(
        id: string
    ): ReturnType<ComplianceServiceShape['verifyEvidenceBundle']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const row = yield* repository.getBundle(id)
            if (row === null) return null
            return {
                bundle: toComplianceBundleView(row),
                verification: verifyComplianceBundle(envelopeOf(row), {
                    key: readComplianceSigningKey(),
                    now: new Date(),
                }),
            }
        })
    }

    exportDsar(
        input: ExportDsarInput
    ): ReturnType<ComplianceServiceShape['exportDsar']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const recorder = yield* AuditRecorderPort
            const readPort = yield* DsarSubjectReadPort
            const now = new Date()
            const subjectUserId = input.subjectUserId ?? null

            const readOutcome = yield* readPort
                .read({ userId: subjectUserId, email: input.subjectEmail })
                .pipe(
                    Effect.match({
                        onFailure: (error) => ({
                            ok: false as const,
                            error,
                        }),
                        onSuccess: (value) => ({
                            ok: true as const,
                            value,
                        }),
                    })
                )

            if (!readOutcome.ok) {
                const reason = `The subject read failed before the export completed: ${messageOf(
                    readOutcome.error
                )}. No artifact was produced.`
                yield* Effect.logWarning(
                    `DSAR export failed for ${input.subjectEmail}: ${reason}`
                )
                const plan = planDsarExport(
                    [],
                    DSAR_EXPORT_SOURCES.map((source) => ({
                        source,
                        reason,
                    }))
                )
                const row = yield* repository.insertDsar({
                    organizationId: input.organizationId ?? null,
                    subjectUserId,
                    subjectEmail: input.subjectEmail,
                    kind: 'export',
                    status: 'failed',
                    requestedBy: input.requestedBy,
                    reason,
                    sources: plan.sources,
                    artifact: null,
                    artifactHash: null,
                    completedAt: null,
                })
                return { request: toDsarRequestView(row), plan }
            }

            const read: DsarSubjectRead = readOutcome.value
            const plan = planDsarExport(
                read.reads.map((entry) => entry.source),
                read.unavailable
            )

            const artifact: Record<string, unknown> = {
                schemaVersion: DSAR_EXPORT_ARTIFACT_VERSION,
                generatedAt: now.toISOString(),
                subject: {
                    userId: subjectUserId,
                    email: input.subjectEmail,
                },
                complete: plan.complete,
                caveats: plan.caveats,
                sources: plan.sources,
                data: read.reads,
            }
            const artifactHash = sha256Hex(canonicalJson(artifact))

            // `completed` says the REQUEST was served, not that every source
            // answered: the artifact's `complete` flag, the caveats and the
            // per-source statuses are the truth about coverage. The schema's
            // status vocabulary has no `partial`, and pretending an incomplete
            // export failed would hide the artifact that WAS delivered.
            const row = yield* repository.insertDsar({
                organizationId: input.organizationId ?? null,
                subjectUserId,
                subjectEmail: input.subjectEmail,
                kind: 'export',
                status: 'completed',
                requestedBy: input.requestedBy,
                reason: plan.complete ? null : plan.caveats.join(' '),
                sources: plan.sources,
                artifact,
                artifactHash,
                completedAt: now,
            })

            yield* recorder.record({
                actorUserId: input.requestedBy,
                actorLabel: input.requestedBy,
                action: 'dsar-exported',
                resourceType: 'dsar-request',
                resourceId: row.id,
                summary: `Completed a DSAR export for ${input.subjectEmail} (${String(plan.sources.filter((source) => source.status === 'collected').length)}/${String(plan.sources.length)} sources collected).`,
                metadata: { changedKeys: ['sources', 'artifactHash'] },
            })

            return { request: toDsarRequestView(row), plan }
        })
    }

    requestDsarErasure(
        input: RequestDsarErasureInput
    ): ReturnType<ComplianceServiceShape['requestDsarErasure']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const recorder = yield* AuditRecorderPort
            const organizationId = input.organizationId ?? null

            const failedRow = (
                reason: string,
                sources: readonly DsarExportSourceStatus[],
                decision: DsarErasureDecision | null = null,
                redactions: ErasureRedactionPlan | null = null
            ): Effect.Effect<
                DsarErasureResult,
                StorageFailure,
                ComplianceRepository | DatabasePort
            > =>
                Effect.gen(function* () {
                    yield* Effect.logWarning(
                        `DSAR erasure failed for ${input.subjectEmail}: ${reason}`
                    )
                    const row = yield* repository.insertDsar({
                        organizationId,
                        subjectUserId: subjectUserId,
                        subjectEmail: input.subjectEmail,
                        kind: 'erasure',
                        status: 'failed',
                        requestedBy: input.requestedBy,
                        reason,
                        refusalCode: null,
                        refusalReason: null,
                        sources,
                        artifact: null,
                        artifactHash: null,
                        completedAt: null,
                    })
                    return {
                        request: toDsarRequestView(row),
                        decision,
                        redactions,
                    }
                })

            const subjectUserId = input.subjectUserId
            if (subjectUserId === null) {
                return yield* failedRow(
                    'No user id was resolved for this subject, so no account could be anonymised. No data was deleted.',
                    [],
                    null,
                    null
                )
            }

            const holds = yield* repository.legalHolds({
                activeOnly: true,
                actorUserId: subjectUserId,
            })
            if (!holds.available) {
                return yield* failedRow(
                    `Legal holds could not be read, so the erasure was not performed: ${holds.reason}`,
                    [
                        {
                            source: 'platform-audit',
                            status: 'unavailable',
                            reason: holds.reason,
                        },
                    ]
                )
            }

            const ownership = yield* repository.dsarOwnership(subjectUserId)
            const openReview = yield* repository.dsarOpenReview(subjectUserId)
            if (!openReview.available) {
                return yield* failedRow(
                    `An open access review could not be ruled out, so the erasure was not performed: ${
                        openReview.reason ?? 'unknown reason'
                    }`,
                    [
                        {
                            source: 'access-reviews',
                            status: 'unavailable',
                            reason:
                                openReview.reason ??
                                'The access-review source was unavailable.',
                        },
                    ]
                )
            }

            const decision = decideDsarErasure({
                subjectUserId: subjectUserId,
                subjectEmail: input.subjectEmail,
                requestedBy: input.requestedBy,
                isSelf: input.isSelf || input.requestedBy === subjectUserId,
                holds: holds.value.map((hold) => ({
                    id: hold.id,
                    reason: hold.reason,
                    scope: hold.scope,
                })),
                isSoleOrganizationOwner: ownership.soleOwnerOf.length > 0,
                hasOpenAccessReview: openReview.open,
            })

            if (!decision.allowed) {
                const row = yield* repository.insertDsar({
                    organizationId,
                    subjectUserId: subjectUserId,
                    subjectEmail: input.subjectEmail,
                    kind: 'erasure',
                    status: 'refused',
                    requestedBy: input.requestedBy,
                    reason: input.reason ?? null,
                    refusalCode: decision.code,
                    refusalReason: decision.reason,
                    sources: [],
                    artifact: null,
                    artifactHash: null,
                    completedAt: null,
                })
                yield* recorder.record({
                    actorUserId: input.requestedBy,
                    actorLabel: input.requestedBy,
                    action: 'dsar-erasure-refused',
                    resourceType: 'dsar-request',
                    resourceId: row.id,
                    summary: `Refused a DSAR erasure for ${input.subjectEmail} with code ${decision.code}.`,
                    metadata: { changedKeys: ['status', 'refusalCode'] },
                })
                return {
                    request: toDsarRequestView(row),
                    decision,
                    redactions: null,
                }
            }

            const plan = planErasureRedactions(subjectUserId)
            const port = yield* Effect.serviceOption(DsarErasurePort)
            if (Option.isNone(port)) {
                return yield* failedRow(
                    'The identity erasure port is not wired in this build. No data was deleted and no completion was recorded.',
                    plan.redactions.map((redaction) => ({
                        source: 'account' as const,
                        status: 'unavailable' as const,
                        reason: `${redaction.table}: ${redaction.note}`,
                    })),
                    decision,
                    plan
                )
            }

            const outcome = yield* port.value
                .erase({
                    subjectUserId: subjectUserId,
                    subjectEmail: input.subjectEmail,
                    requestedBy: input.requestedBy,
                    organizationId,
                })
                .pipe(
                    Effect.match({
                        onFailure: (error) => ({
                            ok: false as const,
                            error,
                        }),
                        onSuccess: (value) => ({
                            ok: true as const,
                            value,
                        }),
                    })
                )

            if (!outcome.ok) {
                return yield* failedRow(
                    `The identity erasure failed, so completion was not recorded: ${messageOf(
                        outcome.error
                    )}`,
                    plan.redactions.map((redaction) => ({
                        source: 'account' as const,
                        status: 'unavailable' as const,
                        reason: `${redaction.table}: ${redaction.note}`,
                    })),
                    decision,
                    plan
                )
            }

            const erasedAt =
                outcome.value.erasedAt instanceof Date
                    ? outcome.value.erasedAt.toISOString()
                    : new Date(outcome.value.erasedAt).toISOString()
            const artifact: Record<string, unknown> = {
                schemaVersion: DSAR_ERASURE_ARTIFACT_VERSION,
                erasedAt,
                subjectUserId: subjectUserId,
                plan,
                applied: outcome.value.applied,
            }
            const artifactHash = sha256Hex(canonicalJson(artifact))
            const row = yield* repository.insertDsar({
                organizationId,
                subjectUserId: subjectUserId,
                subjectEmail: input.subjectEmail,
                kind: 'erasure',
                status: 'completed',
                requestedBy: input.requestedBy,
                reason: input.reason ?? null,
                refusalCode: null,
                refusalReason: null,
                sources: [],
                artifact,
                artifactHash,
                completedAt: new Date(erasedAt),
            })
            yield* recorder.record({
                actorUserId: input.requestedBy,
                actorLabel: input.requestedBy,
                action: 'dsar-erasure-completed',
                resourceType: 'dsar-request',
                resourceId: row.id,
                summary: `Completed a DSAR erasure for ${input.subjectEmail}.`,
                metadata: { changedKeys: ['status', 'artifactHash'] },
            })
            return {
                request: toDsarRequestView(row),
                decision,
                redactions: plan,
            }
        })
    }

    listDsarRequests(
        input: DsarListInput
    ): ReturnType<ComplianceServiceShape['listDsarRequests']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const page = yield* repository.listDsar(input)
            return {
                items: page.rows.map(toDsarRequestView),
                hasMore: page.hasMore,
                nextCursor: page.nextCursor,
            }
        })
    }

    getDsarRequest(
        id: string
    ): ReturnType<ComplianceServiceShape['getDsarRequest']> {
        return Effect.gen(function* () {
            const repository = yield* ComplianceRepository
            const row = yield* repository.getDsar(id)
            return row === null ? null : toDsarRequestView(row)
        })
    }
}

/**
 * The chain facts are resolved by the `audit-chain-verification` selector, but
 * they also belong at the payload's top level. Read them back from the
 * resolved group so the two cannot disagree.
 */
function chainOf(
    groups: readonly {
        readonly control: ControlDefinition
        readonly evidence: readonly ResolvedControlEvidence[]
    }[]
): {
    readonly checked: number
    readonly ok: boolean
    readonly latestCheckpointHash: string | null
} {
    const entry = groups
        .flatMap((group) => group.evidence)
        .find(
            (evidence) => evidence.selector.kind === 'audit-chain-verification'
        )
    if (entry === undefined) {
        return { checked: 0, ok: false, latestCheckpointHash: null }
    }
    const facts = entry.facts
    if (facts.available !== true) {
        return { checked: 0, ok: false, latestCheckpointHash: null }
    }
    return {
        checked: typeof facts.checked === 'number' ? facts.checked : 0,
        ok: facts.ok === true,
        latestCheckpointHash:
            typeof facts.latestCheckpointHash === 'string'
                ? facts.latestCheckpointHash
                : null,
    }
}

export class ComplianceService extends Context.Service<
    ComplianceService,
    ComplianceServiceShape
>()('bff/ComplianceService') {
    static readonly live = ComplianceServiceImpl
}
