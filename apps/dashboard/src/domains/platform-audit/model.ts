import type {
    DsarRequest,
    PlatformAuditLegalHold,
    PlatformAuditLegalHoldStatus,
    RetentionEnforcementRun,
    RetentionScope,
} from '@deployer/bff-contracts'

import { RETENTION_COPY } from './platform-audit-copy'

/**
 * The DSAR status as the design system's tone.
 *
 * `refused` is idle, not fault: a legal-basis refusal is a decided outcome, and a red
 * mark would push an operator to "fix" a correct decision. `failed` is the fault.
 */
export function dsarStatusTone(
    status: DsarRequest['status']
): 'live' | 'fault' | 'idle' {
    return status === 'completed'
        ? 'live'
        : status === 'refused'
          ? 'idle'
          : 'fault'
}

export function legalHoldStatusLabel(
    status: PlatformAuditLegalHoldStatus
): string {
    return RETENTION_COPY.holdStatus[status]
}

export function legalHoldStatusTone(
    hold: Pick<PlatformAuditLegalHold, 'status'>
): 'live' | 'motion' | 'idle' {
    if (hold.status === 'active') return 'live'
    if (hold.status === 'pending') return 'motion'
    return 'idle'
}

export function legalHoldOrganizationLabel(
    hold: Pick<PlatformAuditLegalHold, 'organizationId'>
): string {
    return hold.organizationId ?? RETENTION_COPY.platformOrg
}

function holdPrefix(prefix: string, actor: string | null): string {
    return actor === null ? prefix : `${prefix} ${actor}`
}

export function legalHoldDecisionSummary(
    hold: Pick<
        PlatformAuditLegalHold,
        | 'status'
        | 'requestedBy'
        | 'approvedBy'
        | 'rejectedBy'
        | 'rejectionReason'
        | 'releasedBy'
    >
): string {
    const requested = holdPrefix(
        RETENTION_COPY.requestedByPrefix,
        hold.requestedBy
    )
    if (hold.status === 'pending') {
        return `${requested} · ${RETENTION_COPY.pendingDecision}`
    }
    if (hold.status === 'active') {
        return `${requested} · ${holdPrefix(RETENTION_COPY.approvedByPrefix, hold.approvedBy)}`
    }
    if (hold.status === 'rejected') {
        const rejected = holdPrefix(
            RETENTION_COPY.rejectedByPrefix,
            hold.rejectedBy
        )
        return `${requested} · ${rejected}${hold.rejectionReason === null ? '' : `: ${hold.rejectionReason}`}`
    }
    return `${requested} · ${holdPrefix(RETENTION_COPY.releasedByPrefix, hold.releasedBy)}`
}

export function isHoldPending(
    hold: Pick<PlatformAuditLegalHold, 'status'>
): boolean {
    return hold.status === 'pending'
}

/** Only a pending request can be approved or rejected. */
export function canDecideHold(
    hold: Pick<PlatformAuditLegalHold, 'status'>
): boolean {
    return isHoldPending(hold)
}

/** Only an approved, unreleased hold is active and can be released. */
export function canReleaseHold(
    hold: Pick<PlatformAuditLegalHold, 'status' | 'active'>
): boolean {
    return hold.status === 'active' && hold.active
}

export function formatRunTrigger(
    trigger: RetentionEnforcementRun['trigger']
): string {
    return RETENTION_COPY.runTrigger[trigger]
}

export function formatNullableCount(value: number | null): string {
    return value === null ? '—' : String(value)
}

export function retentionRunFailedOrDegraded(
    run: Pick<RetentionEnforcementRun, 'status'>
): boolean {
    return run.status === 'failed' || run.status === 'degraded'
}

export function runCountsLabel(
    run: Pick<RetentionEnforcementRun, 'eligible' | 'deleted' | 'blockedByHold'>
): string {
    return `${RETENTION_COPY.counts.eligible} ${formatNullableCount(run.eligible)} · ${RETENTION_COPY.counts.deleted} ${formatNullableCount(run.deleted)} · ${RETENTION_COPY.counts.blockedByHold} ${formatNullableCount(run.blockedByHold)}`
}

export function enforceOutcomesSummary(
    runs: readonly Pick<RetentionEnforcementRun, 'status'>[]
): string {
    const failed = runs.filter((run) => run.status === 'failed').length
    const degraded = runs.filter((run) => run.status === 'degraded').length
    if (failed === 0 && degraded === 0) {
        return RETENTION_COPY.enforcementFinished
    }
    return RETENTION_COPY.enforcementFinishedWith(failed, degraded)
}

export function retentionScopeEnforceNote(
    scope: RetentionScope
): string | null {
    return scope === 'runtime_logs' ? RETENTION_COPY.runtimeLogsScopeNote : null
}
