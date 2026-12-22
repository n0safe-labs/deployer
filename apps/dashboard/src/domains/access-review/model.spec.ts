import { describe, expect, it } from 'vitest'

import type {
    AccessReviewExtensionReminderSettings,
    AccessReviewExtensionReviewerSession,
} from '@deployer/bff-contracts/modules/access-review/access-review'

import { ACCESS_REVIEW_EXTENSION_COPY } from './copy'
import {
    assignmentIsRevocable,
    normalizeReviewerTokenInput,
    reminderSettingsFormFromView,
    reminderSettingsSourceLabel,
    reminderSettingsUpdateFromForm,
    reminderSettingsUpdatedLabel,
    reviewerAssignmentCreateFromForm,
    reviewerAssignmentExpiryLabel,
    reviewerAssignmentStatusLabel,
    reviewerCanSubmitDecision,
    reviewerDecisionBlockLabel,
    reviewerDecisionBlockReason,
    reviewerDecisionLabel,
    reviewerGrantSummary,
    reviewerProgressText,
    reviewerRevokeBlockedReason,
    reviewerSessionLockText,
} from './model'

const VIEW: AccessReviewExtensionReminderSettings = {
    organizationId: 'org-1',
    enabled: true,
    cadenceHours: 12,
    maxRemindersPerCampaign: 4,
    configured: true,
    updatedBy: 'u-admin',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

describe('reminder settings model', () => {
    it('loads defaults before a row exists and parses the form', () => {
        expect(reminderSettingsFormFromView(undefined)).toEqual({
            enabled: false,
            cadenceHours: '24',
            maxRemindersPerCampaign: '5',
        })
        expect(reminderSettingsFormFromView(VIEW)).toEqual({
            enabled: true,
            cadenceHours: '12',
            maxRemindersPerCampaign: '4',
        })
        expect(
            reminderSettingsUpdateFromForm({
                enabled: true,
                cadenceHours: '1',
                maxRemindersPerCampaign: '20',
            })
        ).toEqual({
            ok: true,
            value: {
                enabled: true,
                cadenceHours: 1,
                maxRemindersPerCampaign: 20,
            },
        })
    })

    it('rejects out-of-range and non-integer cadence/cap values', () => {
        for (const cadenceHours of ['0', '169', '1.5', 'nope', '']) {
            const parsed = reminderSettingsUpdateFromForm({
                enabled: true,
                cadenceHours,
                maxRemindersPerCampaign: '5',
            })
            expect(parsed.ok).toBe(false)
            if (!parsed.ok) {
                expect(parsed.errors.cadenceHours).toBe(
                    ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.errors.cadence
                )
            }
        }
        for (const maxRemindersPerCampaign of ['0', '21', '2.5', 'x']) {
            const parsed = reminderSettingsUpdateFromForm({
                enabled: true,
                cadenceHours: '24',
                maxRemindersPerCampaign,
            })
            expect(parsed.ok).toBe(false)
            if (!parsed.ok) {
                expect(parsed.errors.maxRemindersPerCampaign).toBe(
                    ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.errors.max
                )
            }
        }
    })

    it('describes persisted vs default settings and audit metadata', () => {
        expect(reminderSettingsSourceLabel(VIEW)).toBe(
            ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.configured
        )
        expect(reminderSettingsSourceLabel(undefined)).toBe(
            ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.defaults
        )
        expect(reminderSettingsUpdatedLabel(VIEW)).toContain('u-admin')
        expect(reminderSettingsUpdatedLabel(undefined)).toBe(
            ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.neverUpdated
        )
    })
})

describe('reviewer assignment model', () => {
    it('validates create form reviewer and TTL bounds', () => {
        expect(
            reviewerAssignmentCreateFromForm({
                reviewerUserId: ' u-admin ',
                expiresInHours: '48',
            })
        ).toEqual({
            ok: true,
            value: { reviewerUserId: 'u-admin', expiresInHours: 48 },
        })
        expect(
            reviewerAssignmentCreateFromForm({
                reviewerUserId: '',
                expiresInHours: '48',
            }).ok
        ).toBe(false)
        expect(
            reviewerAssignmentCreateFromForm({
                reviewerUserId: 'u-admin',
                expiresInHours: '12',
            }).ok
        ).toBe(false)
        expect(
            reviewerAssignmentCreateFromForm({
                reviewerUserId: 'u-admin',
                expiresInHours: '168',
            }).ok
        ).toBe(true)
    })

    it('labels status, expiry and revocability', () => {
        expect(reviewerAssignmentStatusLabel('active')).toBe('Active')
        expect(reviewerAssignmentStatusLabel('expired')).toBe('Expired')
        expect(reviewerAssignmentStatusLabel('revoked')).toBe('Revoked')
        const now = new Date('2026-12-16T12:00:00.000Z')
        expect(
            reviewerAssignmentExpiryLabel('2026-12-16T18:00:00.000Z', now)
        ).toContain('6 hours')
        expect(
            reviewerAssignmentExpiryLabel('2026-12-18T12:00:00.000Z', now)
        ).toContain('2 days')
        expect(
            reviewerAssignmentExpiryLabel('2026-12-15T12:00:00.000Z', now)
        ).toBe('Expired')
        expect(assignmentIsRevocable({ status: 'active' }, true)).toBe(true)
        expect(assignmentIsRevocable({ status: 'active' }, false)).toBe(false)
        expect(assignmentIsRevocable({ status: 'revoked' }, true)).toBe(false)
    })
})

describe('reviewer token screen model', () => {
    const baseItem = {
        appliedAt: null,
        selfReviewBlocked: false,
        decision: null,
    } as const
    const session: Pick<
        AccessReviewExtensionReviewerSession,
        'locked' | 'lockReason'
    > = { locked: false, lockReason: null }

    it('normalizes tokens and block reasons', () => {
        expect(normalizeReviewerTokenInput('  arv_abcdefghijklmnop  ')).toBe(
            'arv_abcdefghijklmnop'
        )
        expect(normalizeReviewerTokenInput('short')).toBeNull()
        expect(reviewerSessionLockText('due_passed')).toBe(
            ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedDuePassed
        )
        expect(reviewerSessionLockText(null)).toBeNull()
        expect(reviewerDecisionBlockReason(session, baseItem)).toBeNull()
        expect(
            reviewerDecisionBlockReason(
                { locked: true, lockReason: 'due_passed' },
                baseItem
            )
        ).toBe(ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedDuePassed)
        expect(
            reviewerDecisionBlockReason(session, {
                ...baseItem,
                selfReviewBlocked: true,
            })
        ).toBe(ACCESS_REVIEW_EXTENSION_COPY.reviewer.selfReviewBlocked)
        expect(
            reviewerDecisionBlockReason(session, {
                ...baseItem,
                appliedAt: '2026-12-10T00:00:00.000Z',
            })
        ).toBe(ACCESS_REVIEW_EXTENSION_COPY.reviewer.appliedBlocked)
        expect(
            reviewerDecisionBlockLabel(
                { locked: true, lockReason: 'campaign_not_active' },
                baseItem
            )
        ).toBe(ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedCampaignNotActive)
    })

    it('blocks role revoke without note and platform-role revoke', () => {
        expect(
            reviewerRevokeBlockedReason(
                {
                    grantKind: 'role_grant',
                    revocable: true,
                    revokeBlockedReason: null,
                },
                { campaign: { scope: 'role' } },
                ''
            )
        ).toContain('Reason')
        expect(
            reviewerRevokeBlockedReason(
                {
                    grantKind: 'role_grant',
                    revocable: true,
                    revokeBlockedReason: null,
                },
                { campaign: { scope: 'role' } },
                'left the team'
            )
        ).toBeNull()
        expect(
            reviewerRevokeBlockedReason(
                {
                    grantKind: 'platform_role',
                    revocable: false,
                    revokeBlockedReason: 'platform role',
                },
                { campaign: { scope: 'organization' } },
                ''
            )
        ).toBe('platform role')
        expect(
            reviewerCanSubmitDecision(
                session,
                baseItem,
                'keep',
                '',
                'organization'
            )
        ).toBe(true)
        expect(
            reviewerCanSubmitDecision(session, baseItem, 'revoke', '', 'role')
        ).toBe(false)
        expect(
            reviewerCanSubmitDecision(
                { locked: true, lockReason: 'due_passed' },
                baseItem,
                'keep',
                '',
                'organization'
            )
        ).toBe(false)
    })

    it('formats decisions, grants and progress', () => {
        expect(reviewerDecisionLabel(null)).toBe('Undecided')
        expect(reviewerDecisionLabel('flag')).toBe('Flag')
        expect(
            reviewerGrantSummary({
                role: 'admin',
                roleLabel: 'Admin',
                scope: 'project',
                scopeId: 'p-1',
                groupName: null,
            })
        ).toBe('Admin · project p-1')
        expect(
            reviewerGrantSummary({
                role: 'admin',
                roleLabel: null,
                scope: 'group',
                scopeId: 'g-1',
                groupName: 'Core',
            })
        ).toBe('admin · Core')
        expect(
            reviewerProgressText({
                campaign: {
                    counts: {
                        total: 5,
                        decided: 2,
                        keep: 1,
                        revoke: 1,
                        flag: 0,
                        undecided: 3,
                        applied: 0,
                        failed: 0,
                    },
                },
            } as never)
        ).toBe('2 of 5 decided · 3 undecided')
    })
})
