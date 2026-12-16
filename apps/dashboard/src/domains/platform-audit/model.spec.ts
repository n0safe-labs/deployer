import { describe, expect, it } from 'vitest'

import type {
    PlatformAuditLegalHold,
    RetentionEnforcementRun,
} from '@deployer/bff-contracts'

import {
    canDecideHold,
    canReleaseHold,
    dsarStatusTone,
    enforceOutcomesSummary,
    formatNullableCount,
    formatRunTrigger,
    isHoldPending,
    legalHoldDecisionSummary,
    legalHoldOrganizationLabel,
    legalHoldStatusLabel,
    legalHoldStatusTone,
    retentionRunFailedOrDegraded,
    retentionScopeEnforceNote,
    runCountsLabel,
} from './model'

function hold(
    overrides: Partial<PlatformAuditLegalHold>
): PlatformAuditLegalHold {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        organizationId: null,
        scope: 'platform_audit',
        actorUserId: null,
        resourceType: null,
        resourceId: null,
        projectId: null,
        windowFrom: null,
        windowTo: null,
        reason: 'litigation hold',
        createdBy: 'admin-1',
        requestedBy: 'admin-1',
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        status: 'pending',
        releasedBy: null,
        releasedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        active: false,
        ...overrides,
    }
}

function run(
    overrides: Partial<RetentionEnforcementRun>
): RetentionEnforcementRun {
    return {
        id: 1,
        scope: 'platform_audit',
        trigger: 'manual',
        status: 'succeeded',
        cutoff: null,
        eligible: 0,
        deleted: 0,
        blockedByHold: 0,
        checkpointId: null,
        error: null,
        notChecked: [],
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: '2026-01-01T00:00:01.000Z',
        ...overrides,
    }
}

describe('dsarStatusTone', () => {
    it('maps a served export to live', () => {
        expect(dsarStatusTone('completed')).toBe('live')
    })

    it('maps a legal-basis refusal to idle, not fault', () => {
        expect(dsarStatusTone('refused')).toBe('idle')
    })

    it('maps a failed execution to fault', () => {
        expect(dsarStatusTone('failed')).toBe('fault')
    })
})

describe('legal hold model', () => {
    it('labels every hold status', () => {
        expect(legalHoldStatusLabel('pending')).toBe('Pending')
        expect(legalHoldStatusLabel('active')).toBe('Active')
        expect(legalHoldStatusLabel('rejected')).toBe('Rejected')
        expect(legalHoldStatusLabel('released')).toBe('Released')
    })

    it('maps hold status to tones', () => {
        expect(legalHoldStatusTone(hold({ status: 'active' }))).toBe('live')
        expect(legalHoldStatusTone(hold({ status: 'pending' }))).toBe('motion')
        expect(legalHoldStatusTone(hold({ status: 'rejected' }))).toBe('idle')
        expect(legalHoldStatusTone(hold({ status: 'released' }))).toBe('idle')
    })

    it('labels platform-wide holds as Platform and scoped holds by id', () => {
        expect(legalHoldOrganizationLabel(hold({ organizationId: null }))).toBe(
            'Platform'
        )
        expect(
            legalHoldOrganizationLabel(hold({ organizationId: 'org-1' }))
        ).toBe('org-1')
    })

    it('summarises requester and decision for every status', () => {
        expect(
            legalHoldDecisionSummary(
                hold({ status: 'pending', requestedBy: 'req-1' })
            )
        ).toBe('Requested by req-1 · Awaiting approval')
        expect(
            legalHoldDecisionSummary(
                hold({
                    status: 'active',
                    requestedBy: 'req-1',
                    approvedBy: 'app-1',
                    active: true,
                })
            )
        ).toBe('Requested by req-1 · Approved by app-1')
        expect(
            legalHoldDecisionSummary(
                hold({
                    status: 'rejected',
                    requestedBy: 'req-1',
                    rejectedBy: 'dec-1',
                    rejectionReason: 'too broad',
                })
            )
        ).toBe('Requested by req-1 · Rejected by dec-1: too broad')
        expect(
            legalHoldDecisionSummary(
                hold({
                    status: 'released',
                    requestedBy: 'req-1',
                    releasedBy: 'rel-1',
                })
            )
        ).toBe('Requested by req-1 · Released by rel-1')
    })

    it('allows decisions only on pending holds', () => {
        expect(isHoldPending(hold({ status: 'pending' }))).toBe(true)
        expect(canDecideHold(hold({ status: 'pending' }))).toBe(true)
        expect(canDecideHold(hold({ status: 'active' }))).toBe(false)
        expect(canDecideHold(hold({ status: 'rejected' }))).toBe(false)
        expect(canDecideHold(hold({ status: 'released' }))).toBe(false)
    })

    it('allows release only on an active, unreleased hold', () => {
        expect(canReleaseHold(hold({ status: 'active', active: true }))).toBe(
            true
        )
        expect(canReleaseHold(hold({ status: 'active', active: false }))).toBe(
            false
        )
        expect(canReleaseHold(hold({ status: 'pending' }))).toBe(false)
        expect(canReleaseHold(hold({ status: 'rejected' }))).toBe(false)
        expect(canReleaseHold(hold({ status: 'released' }))).toBe(false)
    })
})

describe('retention model', () => {
    it('labels every run trigger including dry_run', () => {
        expect(formatRunTrigger('scheduled')).toBe('Scheduled')
        expect(formatRunTrigger('manual')).toBe('Manual')
        expect(formatRunTrigger('dry_run')).toBe('Dry run')
    })

    it('formats nullable counts as an em dash, never as zero', () => {
        expect(formatNullableCount(null)).toBe('—')
        expect(formatNullableCount(0)).toBe('0')
        expect(formatNullableCount(12)).toBe('12')
    })

    it('builds a run counts label without turning null into zero', () => {
        expect(
            runCountsLabel(
                run({
                    eligible: 5,
                    deleted: null,
                    blockedByHold: null,
                })
            )
        ).toBe('eligible 5 · deleted — · blocked by hold —')
    })

    it('treats only failed or degraded runs as issues', () => {
        expect(retentionRunFailedOrDegraded(run({ status: 'failed' }))).toBe(
            true
        )
        expect(retentionRunFailedOrDegraded(run({ status: 'degraded' }))).toBe(
            true
        )
        expect(retentionRunFailedOrDegraded(run({ status: 'succeeded' }))).toBe(
            false
        )
        expect(retentionRunFailedOrDegraded(run({ status: 'partial' }))).toBe(
            false
        )
    })

    it('summarises enforcement outcomes across runs', () => {
        expect(
            enforceOutcomesSummary([
                run({ status: 'succeeded' }),
                run({ status: 'partial' }),
            ])
        ).toBe('Retention enforcement finished')
        expect(enforceOutcomesSummary([run({ status: 'degraded' })])).toBe(
            'Retention enforcement finished with 0 failed and 1 degraded scope'
        )
        expect(
            enforceOutcomesSummary([
                run({ status: 'failed' }),
                run({ status: 'degraded' }),
            ])
        ).toBe(
            'Retention enforcement finished with 1 failed and 1 degraded scopes'
        )
    })

    it('explains the runtime_logs degraded path and leaves other scopes unannotated', () => {
        expect(retentionScopeEnforceNote('runtime_logs')).toContain(
            'not exposed to the BFF'
        )
        expect(retentionScopeEnforceNote('auth_audit')).toBeNull()
        expect(retentionScopeEnforceNote('platform_audit')).toBeNull()
    })
})
