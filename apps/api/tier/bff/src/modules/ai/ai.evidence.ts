import type {
    InboxIncidentDetail,
    ReleaseDetail,
    ReleaseDiagnosis,
} from '@deployer/bff-contracts'
import type {
    AiEvidence,
    AiSuggestionKind,
} from '@deployer/bff-contracts/modules/ai'

import { boundAiLogExcerpt, redactAiText } from './ai.redaction'
import { sha256Hex } from './ai.prompt'

/**
 * Evidence assembly: the platform's own reads become labelled, redacted blocks.
 *
 * ── WHY THIS IS SEPARATE FROM THE SERVICE ──────────────────────────────────
 * The service decides WHEN to read (and which service owns the fact); this file
 * decides what the model is allowed to see. Keeping the shaping pure makes the
 * redaction and bounding testable without a database, a provider or a request.
 *
 * ── WHY EVERY BLOCK NAMES ITS SOURCE ──────────────────────────────────────
 * The model is asked to ground its answer in the evidence. A block that says
 * "log excerpt the operator supplied" is not the same fact as "the runtime's
 * recorded release error", and the difference is exactly what an operator needs
 * when judging the answer. `notChecked` is carried into the evidence too: a
 * source that did not answer must not look like an empty healthy one.
 */

/** Per-block cap, so one noisy field cannot crowd out every other block. */
const BLOCK_MAX_CHARS = 4_000

/** Timeline entries are history, not a log dump. */
const TIMELINE_MAX = 40
const DELIVERIES_MAX = 20
const PHASES_MAX = 40
const FINDINGS_MAX = 10

export type AiEvidenceDraft = {
    readonly evidence: readonly AiEvidence[]
    /** How many secret-shaped spans the redactor replaced across all blocks. */
    readonly redactionCount: number
    /** True when a bound (lines, blocks or characters) cut content. */
    readonly truncated: boolean
}

/** Redact one block and clip it to the per-block cap. */
function block(
    source: string,
    label: string,
    text: string
): { block: AiEvidence; redactions: number; clipped: boolean } {
    const redacted = redactAiText(text)
    const clipped = redacted.text.length > BLOCK_MAX_CHARS
    return {
        block: {
            source,
            label,
            text: clipped
                ? `${redacted.text.slice(0, BLOCK_MAX_CHARS)}\n…[truncated]`
                : redacted.text,
        },
        redactions: redacted.count,
        clipped,
    }
}

function collect(
    drafts: readonly {
        block: AiEvidence
        redactions: number
        clipped: boolean
    }[]
): AiEvidenceDraft {
    return {
        evidence: drafts.map((draft) => draft.block),
        redactionCount: drafts.reduce(
            (sum, draft) => sum + draft.redactions,
            0
        ),
        truncated: drafts.some((draft) => draft.clipped),
    }
}

const orNone = (value: string | null): string => value ?? 'unknown'

/**
 * An incident as the inbox read it: header, correlated timeline, deliveries,
 * the last verification and the postmortem state.
 *
 * The blocks mirror what the incident strip shows, because an answer that
 * disagrees with the screen is worse than no answer.
 */
export function incidentEvidence(detail: InboxIncidentDetail): AiEvidenceDraft {
    const incident = detail.incident
    const drafts: ReturnType<typeof block>[] = []

    drafts.push(
        block(
            'inbox',
            'Incident header',
            [
                `Id: ${incident.id}`,
                `Title: ${incident.title}`,
                `Severity: ${incident.severity}`,
                `State: ${incident.state}`,
                `Resource: ${incident.resourceType} ${orNone(incident.resourceId)}`,
                `Opened: ${incident.openedAt}`,
                `Closed: ${orNone(incident.closedAt)}`,
                `Acknowledged: ${orNone(incident.acknowledgedAt)}`,
                `Channels: ${String(incident.channelCount)}; notifications: ${String(incident.notifyCount)}`,
                `Blocks not checked: ${detail.notChecked.length === 0 ? 'none' : detail.notChecked.join(', ')}`,
            ].join('\n')
        )
    )

    if (detail.timeline.length > 0) {
        const visible = detail.timeline.slice(-TIMELINE_MAX)
        drafts.push(
            block(
                'inbox',
                'Incident timeline',
                [
                    ...(detail.timeline.length > visible.length
                        ? ['(older entries omitted)']
                        : []),
                    ...visible.map(
                        (entry) =>
                            `- ${entry.at} ${entry.kind}: ${entry.title}${entry.detail === null ? '' : ` — ${entry.detail}`}`
                    ),
                ].join('\n')
            )
        )
    }

    if (detail.deliveries.length > 0) {
        const visible = detail.deliveries.slice(0, DELIVERIES_MAX)
        drafts.push(
            block(
                'inbox',
                'Notification deliveries',
                [
                    ...visible.map(
                        (delivery) =>
                            `- ${delivery.createdAt} ${orNone(delivery.channelName)} ${delivery.status}${delivery.statusCode === null ? '' : ` (${String(delivery.statusCode)})`}${delivery.error === null ? '' : `: ${delivery.error}`}`
                    ),
                    ...(detail.deliveries.length > visible.length
                        ? [
                              `(${String(detail.deliveries.length - visible.length)} more omitted)`,
                          ]
                        : []),
                ].join('\n')
            )
        )
    }

    if (detail.verification !== null) {
        const verification = detail.verification
        drafts.push(
            block(
                'inbox',
                'Last recovery verification',
                [
                    `Checked at: ${verification.checkedAt}`,
                    `Verified: ${String(verification.verified)}`,
                    verification.replicas === null
                        ? 'Replicas: unknown'
                        : `Replicas: ${String(verification.replicas.running)}/${String(verification.replicas.total)} running`,
                    verification.url === null
                        ? 'URL probe: not attempted'
                        : `URL probe: ${verification.url.url ?? 'no url'} ${verification.url.ok ? 'ok' : 'failed'}${verification.url.statusCode === null ? '' : ` (HTTP ${String(verification.url.statusCode)})`}${verification.url.error === null ? '' : `: ${verification.url.error}`}`,
                ].join('\n')
            )
        )
    }

    if (detail.postmortem !== null) {
        drafts.push(
            block(
                'inbox',
                'Postmortem',
                `Status: ${detail.postmortem.status}; actions: ${String(detail.postmortem.actionCount)} (${String(detail.postmortem.openActionCount)} open)`
            )
        )
    }

    return collect(drafts)
}

/**
 * A failed release: the runtime's recorded facts plus the existing deterministic
 * diagnosis. The diagnosis text is already redacted by `release-diagnosis.ts`;
 * the redactor here runs again because "already sanitized" is a claim this file
 * should not have to trust.
 */
export function releaseEvidence(
    detail: ReleaseDetail,
    diagnosis: ReleaseDiagnosis | null
): AiEvidenceDraft {
    const drafts: ReturnType<typeof block>[] = []

    drafts.push(
        block(
            'releases',
            'Release header',
            [
                `Id: ${detail.id}`,
                `Name: ${detail.name}`,
                `Service: ${orNone(detail.serviceName)} (${detail.serviceId})`,
                `Project: ${orNone(detail.projectName)}`,
                `Environment: ${detail.environment}`,
                `Status: ${detail.status}`,
                `Source: ${detail.source}${detail.branch === null ? '' : ` ${detail.branch}`}${detail.commit === null ? '' : ` @ ${detail.commit}`}`,
                `Created: ${detail.createdAt}`,
                `Finished: ${orNone(detail.finishedAt)}`,
                `Duration: ${detail.durationMs === null ? 'unknown' : `${String(detail.durationMs)}ms`}`,
                `Blocks not checked: ${detail.notChecked.length === 0 ? 'none' : detail.notChecked.join(', ')}`,
            ].join('\n')
        )
    )

    if (detail.errorMessage !== null) {
        drafts.push(block('releases', 'Release error', detail.errorMessage))
    }

    if (detail.phases.length > 0) {
        drafts.push(
            block(
                'releases',
                'Release phases',
                detail.phases
                    .slice(-PHASES_MAX)
                    .map(
                        (phase) =>
                            `- ${phase.label}: ${phase.state}${phase.detail === null ? '' : ` — ${phase.detail}`}`
                    )
                    .join('\n')
            )
        )
    }

    if (detail.verification !== null) {
        drafts.push(
            block(
                'releases',
                'Release verification',
                `Checked at: ${detail.verification.checkedAt}; ok: ${String(detail.verification.ok)}${detail.verification.statusCode === null ? '' : `; HTTP ${String(detail.verification.statusCode)}`}${detail.verification.error === null ? '' : `; error: ${detail.verification.error}`}`
            )
        )
    }

    if (detail.autoRollback !== null) {
        drafts.push(
            block(
                'releases',
                'Automatic rollback',
                `Status: ${detail.autoRollback.status}; attempts: ${String(detail.autoRollback.attempts)}; reason: ${orNone(detail.autoRollback.reason)}; target: ${orNone(detail.autoRollback.targetDeploymentId)}`
            )
        )
    }

    if (detail.securityScan !== null) {
        const scan = detail.securityScan
        drafts.push(
            block(
                'releases',
                'Security scan',
                `Status: ${scan.status}; threshold: ${scan.threshold}; findings: ${String(scan.totalFindings)} (critical ${String(scan.counts.critical)}, high ${String(scan.counts.high)}, medium ${String(scan.counts.medium)}, low ${String(scan.counts.low)}); scanners: ${scan.scanners.join(', ') || 'none'}`
            )
        )
    }

    if (diagnosis !== null) {
        const findings = diagnosis.findings.slice(0, FINDINGS_MAX)
        const lines: string[] = [
            `Scanned lines: ${String(diagnosis.scannedLines)}; truncated: ${String(diagnosis.logsTruncated)}`,
        ]
        for (const finding of findings) {
            lines.push(
                `- [${finding.severity}] ${finding.code}: ${finding.title} — ${finding.cause}`
            )
            for (const evidence of finding.evidence) {
                lines.push(`  evidence (${evidence.source}): ${evidence.text}`)
            }
            lines.push(`  next actions: ${finding.nextActions.join(' | ')}`)
        }
        if (diagnosis.findings.length === 0 && diagnosis.note !== null) {
            lines.push(`Note: ${diagnosis.note}`)
        }
        drafts.push(
            block(
                'release-diagnosis',
                'Deterministic diagnosis',
                lines.join('\n')
            )
        )
    }

    return collect(drafts)
}

/**
 * The one caller-supplied block.
 *
 * Line-bounded first (the newest lines are kept), then redacted. `truncated` is
 * true when the line bound dropped something; redaction is counted separately
 * so the ledger can say "12 redactions" without claiming the text was cut.
 */
export function logExcerptEvidence(excerpt: string): AiEvidenceDraft {
    const bounded = boundAiLogExcerpt(excerpt)
    const drafted = block('logs', 'Operator-supplied log excerpt', bounded.text)
    return {
        evidence: [drafted.block],
        redactionCount: drafted.redactions,
        truncated: bounded.truncated || drafted.clipped,
    }
}

export type AiSanitizedQuestion = {
    readonly question: string | null
    readonly questionHash: string | null
    readonly redactionCount: number
}

/** Redact the operator's question and hash the sanitized value. */
export function sanitizeQuestion(
    question: string | undefined
): AiSanitizedQuestion {
    if (question === undefined) {
        return { question: null, questionHash: null, redactionCount: 0 }
    }
    const redacted = redactAiText(question)
    return {
        question: redacted.text,
        questionHash: sha256Hex(redacted.text),
        redactionCount: redacted.count,
    }
}

/** The labels a prompt may carry; exported so a spec can assert the vocabulary. */
export function evidenceForKind(
    kind: AiSuggestionKind
): readonly AiEvidence['source'][] {
    switch (kind) {
        case 'incident_summary':
            return ['inbox']
        case 'failure_explanation':
            return ['releases', 'release-diagnosis', 'logs']
        case 'runbook_step':
            return ['inbox', 'releases', 'release-diagnosis']
    }
}
