import { describe, expect, it } from 'vitest'

import type { FeatureFlag } from '@deployer/bff-contracts/modules/flags'

import {
    delegationScopeLabel,
    mergeSchedulePatchPreview,
    patchSummary,
    scheduleConflictReason,
    scheduleDueLabel,
    scheduleErrorMessage,
    scheduleFailureLabel,
    scheduleFailureMessage,
    scheduleStatusLabel,
    scheduleStatusTone,
    type ScheduleConflictReason,
} from './model'

const flag: FeatureFlag = {
    id: '11111111-1111-4111-8111-111111111111',
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: 'old description',
    kind: 'boolean',
    value: true,
    enabled: true,
    scopeKind: 'platform',
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 3,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

describe('schedule status presentation', () => {
    it('labels and tones every declared status', () => {
        expect(scheduleStatusLabel('pending_approval')).toBe('Pending approval')
        expect(scheduleStatusLabel('approved')).toBe('Approved')
        expect(scheduleStatusLabel('applied')).toBe('Applied')
        expect(scheduleStatusLabel('rejected')).toBe('Rejected')
        expect(scheduleStatusLabel('cancelled')).toBe('Cancelled')
        expect(scheduleStatusLabel('refused')).toBe('Refused')
        expect(scheduleStatusTone('pending_approval')).toBe('motion')
        expect(scheduleStatusTone('approved')).toBe('live')
        expect(scheduleStatusTone('applied')).toBe('live')
        expect(scheduleStatusTone('rejected')).toBe('fault')
        expect(scheduleStatusTone('refused')).toBe('fault')
        expect(scheduleStatusTone('cancelled')).toBe('idle')
    })
})

describe('patch summary and merge preview', () => {
    it('summarises each patched field without inventing defaults', () => {
        expect(
            patchSummary({ enabled: false, rolloutPercentage: 25, priority: 4 })
        ).toBe('Enabled → off; Priority → 4; Rollout → 25% of subjects')
        expect(patchSummary({ description: 'new' })).toBe('Description updated')
        expect(patchSummary({})).toBe('No fields changed')
    })

    it('merges only supplied patch fields over the current row', () => {
        const preview = mergeSchedulePatchPreview(flag, {
            enabled: false,
            value: false,
            name: 'Checkout off',
        })
        expect(preview).toMatchObject({
            name: 'Checkout off',
            description: 'old description',
            enabled: false,
            value: false,
            priority: 0,
            rolloutPercentage: 100,
        })
    })
})

describe('conflict and refusal mapping', () => {
    it('maps failure codes to operator-facing labels and honest messages', () => {
        expect(scheduleFailureLabel('flag_change_pending_approval')).toContain(
            'Approval'
        )
        expect(scheduleFailureLabel('flag_schedule_conflict')).toContain(
            'conflict'
        )
        expect(scheduleFailureLabel(null)).toBe('')
        expect(
            scheduleFailureMessage('flag_change_pending_approval')
        ).toContain('refused without changing the flag')
        expect(scheduleFailureMessage('flag_schedule_conflict')).toContain(
            'Reload the flag'
        )
    })

    it('reads custom 409 reasons from data.reason or code', () => {
        const reasons: ScheduleConflictReason[] = [
            'flag_change_pending_approval',
            'flag_schedule_conflict',
        ]
        expect(
            scheduleConflictReason({
                data: { reason: 'flag_schedule_conflict' },
            })
        ).toBe('flag_schedule_conflict')
        expect(
            scheduleConflictReason({ code: 'flag_change_pending_approval' })
        ).toBe('flag_change_pending_approval')
        expect(scheduleConflictReason({ code: 'CONFLICT' })).toBeNull()
        for (const reason of reasons) {
            expect(scheduleErrorMessage({ data: { reason } })).toBe(
                scheduleFailureMessage(reason)
            )
        }
        expect(scheduleErrorMessage(new Error('plain refusal'))).toBe(
            'plain refusal'
        )
        expect(scheduleErrorMessage({})).toContain('refused')
    })
})

describe('delegation and due formatting', () => {
    it('labels delegation scope', () => {
        expect(delegationScopeLabel('organization', null)).toBe(
            'Organization-wide'
        )
        expect(
            delegationScopeLabel('flag', '11111111-1111-4111-8111-111111111111')
        ).toBe('Flag 11111111')
        expect(delegationScopeLabel('flag', null)).toBe('One flag')
    })

    it('formats due windows and overdue explicitly', () => {
        const now = new Date('2026-12-16T12:00:00.000Z')
        expect(scheduleDueLabel('2026-12-16T11:59:00.000Z', now)).toBe(
            'Due now'
        )
        expect(scheduleDueLabel('2026-12-16T12:00:00.000Z', now)).toBe(
            'Due now'
        )
        expect(scheduleDueLabel('2026-12-16T12:25:00.000Z', now)).toBe(
            'In 25 min'
        )
        expect(scheduleDueLabel('2026-12-16T15:00:00.000Z', now)).toBe('In 3 h')
        expect(scheduleDueLabel('2026-12-20T12:00:00.000Z', now)).toBe('In 4 d')
        expect(scheduleDueLabel('not-a-date', now)).toBe('Unknown time')
    })
})
