import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import type {
    ComplianceEvidenceBundle,
    ComplianceEvidenceBundleResult,
    ComplianceVerification,
    DsarErasureResult,
    DsarExportResult,
    DsarRequest,
} from '@deployer/bff-contracts'
import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ComplianceRecordNotFoundError } from '../compliance.record-not-found.error'
import { PlatformAudit } from '../platform-audit.access'
import {
    ComplianceService,
    type DsarRequestView,
    type EvidenceBundleResult,
    type StoredComplianceBundle,
} from '../services/compliance.service'

import type {
    DsarErasureDecision,
    DsarExportPlan,
} from '../domain/compliance.dsar'
import type {
    ErasureRedactionPlan,
    ErasureRedaction,
    ErasureRetention,
} from '../domain/compliance.dsar'

const contract = bffContract.audit

const ADMIN_ROLES = ['superAdmin', 'admin'] as const

/**
 * The exact stored shapes are readonly in the service (they are also returned to
 * internal callers). The wire contract models plain JSON arrays, so the controller
 * is the one place that copies the outer arrays — no deep clone, no data change.
 */
function bundleView(bundle: StoredComplianceBundle): ComplianceEvidenceBundle {
    return {
        ...bundle,
        payload: { ...bundle.payload },
        summary: { ...bundle.summary },
        caveats: [...bundle.caveats],
    }
}

function verificationView(
    verification: EvidenceBundleResult['verification']
): ComplianceVerification {
    return {
        ok: verification.ok,
        checks: verification.checks.map((check) => ({
            id: check.id,
            ok: check.ok,
            detail: check.detail,
        })),
    }
}

function bundleResultView(
    result: EvidenceBundleResult
): ComplianceEvidenceBundleResult {
    return {
        bundle: bundleView(result.bundle),
        verification: verificationView(result.verification),
    }
}

function dsarView(request: DsarRequestView): DsarRequest {
    return {
        ...request,
        sources: request.sources.map((source) => ({ ...source })),
        artifact: request.artifact === null ? null : { ...request.artifact },
    }
}

function exportPlanView(plan: DsarExportPlan): DsarExportResult['plan'] {
    return {
        sources: plan.sources.map((source) => ({ ...source })),
        complete: plan.complete,
        caveats: [...plan.caveats],
    }
}

function decisionView(
    decision: DsarErasureDecision
): DsarErasureResult['decision'] {
    if (decision.allowed) return { allowed: true }
    if (decision.code === 'legal-hold') {
        return {
            allowed: false,
            code: decision.code,
            reason: decision.reason,
            holdIds: [...decision.holdIds],
        }
    }
    return {
        allowed: false,
        code: decision.code,
        reason: decision.reason,
    }
}

type RedactionView = NonNullable<
    DsarErasureResult['redactions']
>['redactions'][number]
type RetentionView = NonNullable<
    DsarErasureResult['redactions']
>['retained'][number]

function redactionView(redaction: ErasureRedaction): RedactionView {
    return { ...redaction, fields: [...redaction.fields] }
}

function retentionView(retention: ErasureRetention): RetentionView {
    return { ...retention, fields: [...retention.fields] }
}

function redactionPlanView(
    plan: ErasureRedactionPlan
): NonNullable<DsarErasureResult['redactions']> {
    return {
        subjectUserId: plan.subjectUserId,
        redactions: plan.redactions.map(redactionView),
        retained: plan.retained.map(retentionView),
    }
}

/**
 * The compliance evidence and DSAR surface (`B07`).
 *
 * Reads need `audit:read`. Generating a bundle, exporting a subject and erasing an
 * account need `audit:export` AND a platform-administration role: the first two lift
 * personal data out of the platform, and the third removes it.
 *
 * `generatedBy` / `requestedBy` come from the session, never the body. The erasure
 * body's `reason` is carried into the DSAR row and the identity audit detail.
 */
@Controller()
export class ComplianceController {
    @Implement(contract.evidence.generate)
    generateEvidence() {
        return procedure(contract.evidence.generate)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const compliance = yield* ComplianceService
                const user = context.auth.requireAuth().user
                const result = yield* compliance.generateEvidenceBundle({
                    organizationId: input.organizationId ?? null,
                    from: input.from,
                    to: input.to,
                    generatedBy: user.id,
                })
                return bundleResultView(result)
            })
    }

    @Implement(contract.evidence.list)
    listEvidence() {
        return procedure(contract.evidence.list)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const compliance = yield* ComplianceService
                const page = yield* compliance.listEvidenceBundles(input.query)
                return {
                    items: page.items.map(bundleView),
                    hasMore: page.hasMore,
                    nextCursor: page.nextCursor,
                }
            })
    }

    @Implement(contract.evidence.get)
    getEvidence() {
        return procedure(contract.evidence.get)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const compliance = yield* ComplianceService
                const bundle = yield* compliance.getEvidenceBundle(
                    input.params.id
                )
                if (bundle === null) {
                    return yield* new ComplianceRecordNotFoundError({
                        record: 'evidence bundle',
                        id: input.params.id,
                    })
                }
                return bundleView(bundle)
            })
    }

    @Implement(contract.evidence.verify)
    verifyEvidence() {
        return procedure(contract.evidence.verify)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const compliance = yield* ComplianceService
                const result = yield* compliance.verifyEvidenceBundle(
                    input.params.id
                )
                if (result === null) {
                    return yield* new ComplianceRecordNotFoundError({
                        record: 'evidence bundle',
                        id: input.params.id,
                    })
                }
                return bundleResultView(result)
            })
    }

    @Implement(contract.dsar.export)
    exportDsar() {
        return procedure(contract.dsar.export)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const compliance = yield* ComplianceService
                const user = context.auth.requireAuth().user
                const result = yield* compliance.exportDsar({
                    organizationId: input.organizationId ?? null,
                    subjectUserId: input.subjectUserId ?? null,
                    subjectEmail: input.subjectEmail,
                    requestedBy: user.id,
                })
                return {
                    request: dsarView(result.request),
                    plan: exportPlanView(result.plan),
                }
            })
    }

    @Implement(contract.dsar.erasure)
    eraseDsar() {
        return procedure(contract.dsar.erasure)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const compliance = yield* ComplianceService
                const user = context.auth.requireAuth().user
                const subjectUserId = input.subjectUserId ?? null
                const result = yield* compliance.requestDsarErasure({
                    organizationId: input.organizationId ?? null,
                    subjectUserId,
                    subjectEmail: input.subjectEmail,
                    requestedBy: user.id,
                    // A subject erasing themselves is refused by the domain rule;
                    // the BFF states the fact so identity does not have to infer it.
                    isSelf: subjectUserId !== null && subjectUserId === user.id,
                    reason: input.reason,
                })
                return {
                    request: dsarView(result.request),
                    decision:
                        result.decision === null
                            ? null
                            : decisionView(result.decision),
                    redactions:
                        result.redactions === null
                            ? null
                            : redactionPlanView(result.redactions),
                }
            })
    }

    @Implement(contract.dsar.list)
    listDsar() {
        return procedure(contract.dsar.list)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const compliance = yield* ComplianceService
                const page = yield* compliance.listDsarRequests(input.query)
                return {
                    items: page.items.map(dsarView),
                    hasMore: page.hasMore,
                    nextCursor: page.nextCursor,
                }
            })
    }

    @Implement(contract.dsar.get)
    getDsar() {
        return procedure(contract.dsar.get)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const compliance = yield* ComplianceService
                const request = yield* compliance.getDsarRequest(
                    input.params.id
                )
                if (request === null) {
                    return yield* new ComplianceRecordNotFoundError({
                        record: 'DSAR request',
                        id: input.params.id,
                    })
                }
                return dsarView(request)
            })
    }
}
