import { describe, expect, it } from 'vitest'

import {
    actionGroupOf,
    auditCorrelationFields,
    auditServerFilters,
    blockedReviewersOf,
    buildDirectory,
    canAssignReviewer,
    daysUntil,
    describeRole,
    expiringSoon,
    expiryPresets,
    isRealSubjectUserId,
    rangeBounds,
    reminderDependencyNote,
    reminderRefusalReason,
    reminderStatusLabel,
    resolveActor,
    resolveTarget,
    resourceOf,
    recurrenceLabel,
    reviewerBlockedReason,
    reviewerCapabilityLabel,
    reviewerLabel,
    reviewersLabel,
    reviewersOf,
    reviewCampaignScope,
    reviewGrantLabel,
    reviewLastUsedLabel,
    reviewOverdue,
    reviewProgress,
    reviewStatusLabel,
    type AuditFilterState,
} from './model'

const NOW = new Date('2026-11-25T12:00:00Z')
const directory = buildDirectory([
    { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' },
])

describe('resolveActor', () => {
    it('names a user the directory knows', () => {
        const view = resolveActor(
            { kind: 'user', id: 'u1', label: 'User u1' },
            directory
        )
        expect(view.label).toBe('Ada Lovelace')
        expect(view.email).toBe('ada@example.com')
        expect(view.href).toBe('/access/users/u1')
    })

    it('keeps the recorded label for an unknown user and marks it unresolved', () => {
        const view = resolveActor(
            { kind: 'user', id: 'zz', label: 'User zz' },
            directory
        )
        expect(view).toEqual({
            label: 'User zz',
            email: null,
            known: false,
            href: null,
        })
    })

    it('leaves system actors alone', () => {
        const view = resolveActor(
            { kind: 'system', id: null, label: 'System' },
            directory
        )
        expect(view.label).toBe('System')
        expect(view.known).toBe(true)
    })
})

describe('resolveTarget', () => {
    it('returns null without a target and a name for a known one', () => {
        expect(resolveTarget(null, directory)).toBeNull()
        expect(resolveTarget('u1', directory)?.label).toBe('Ada Lovelace')
        expect(resolveTarget('other', directory)?.known).toBe(false)
    })
})

describe('action families', () => {
    it('groups by verb', () => {
        expect(actionGroupOf('role-change')).toBe('changed')
        expect(actionGroupOf('invitation-create')).toBe('created')
        expect(actionGroupOf('api-key-revoke')).toBe('removed')
        expect(actionGroupOf('user-login')).toBe('sign-in')
        expect(actionGroupOf('something')).toBe('other')
    })

    it('groups by noun', () => {
        expect(resourceOf('invitation-create')).toBe('invitations')
        expect(resourceOf('role-change')).toBe('roles')
        expect(resourceOf('api-key-revoke')).toBe('keys')
        expect(resourceOf('session-revoke')).toBe('sessions')
        expect(resourceOf('user-suspend')).toBe('people')
    })
})

describe('rangeBounds and auditServerFilters', () => {
    const baseState: AuditFilterState = {
        action: '',
        actorId: '',
        targetId: '',
        group: 'all',
        resource: 'all',
        outcome: 'all',
        range: 'any',
        from: '',
        to: '',
    }

    it('has no bounds for any time', () => {
        expect(rangeBounds('any', NOW)).toEqual({ from: null, to: null })
        expect(
            auditServerFilters(
                {
                    ...baseState,
                    range: 'any',
                    from: '2026-11-01',
                    to: '2026-11-02',
                },
                NOW
            )
        ).toEqual({})
    })

    it('maps raw fields and enum filters to server query fields', () => {
        expect(
            auditServerFilters(
                {
                    ...baseState,
                    action: 'role-change',
                    actorId: 'u-1',
                    targetId: 'u-2',
                    group: 'changed',
                    resource: 'roles',
                    outcome: 'refused',
                },
                NOW
            )
        ).toEqual({
            action: 'role-change',
            actorId: 'u-1',
            targetId: 'u-2',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
        })
    })

    it('converts presets to ISO bounds and ignores from/to outside custom', () => {
        const week = auditServerFilters(
            {
                ...baseState,
                range: '7d',
                from: '2020-01-01',
                to: '2020-01-02',
            },
            NOW
        )
        expect(week).toEqual({
            from: new Date(
                NOW.getTime() - 7 * 24 * 60 * 60 * 1000
            ).toISOString(),
        })
        const month = auditServerFilters(
            {
                ...baseState,
                range: '30d',
                from: '2020-01-01',
                to: '2020-01-02',
            },
            NOW
        )
        expect(month).toEqual({
            from: new Date(
                NOW.getTime() - 30 * 24 * 60 * 60 * 1000
            ).toISOString(),
        })
        const today = auditServerFilters(
            {
                ...baseState,
                range: 'today',
                from: '2020-01-01',
                to: '2020-01-02',
            },
            NOW
        )
        expect(Object.keys(today)).toEqual(['from'])
        expect(new Date(today.from ?? '').getHours()).toBe(0)
        expect(today.to).toBeUndefined()
    })

    it('reads custom days as inclusive ISO bounds and omits garbage', () => {
        const custom = auditServerFilters(
            {
                ...baseState,
                range: 'custom',
                from: '2026-11-01',
                to: '2026-11-02',
            },
            NOW
        )
        expect(custom.from).toBeDefined()
        expect(custom.to).toBeDefined()
        expect(Date.parse(custom.to ?? '')).toBeGreaterThan(
            Date.parse(custom.from ?? '')
        )
        expect(
            auditServerFilters(
                { ...baseState, range: 'custom', from: 'nope', to: '' },
                NOW
            )
        ).toEqual({})
    })

    it('rejects impossible custom calendar dates instead of rolling them over', () => {
        expect(rangeBounds('custom', NOW, '2026-02-31', '')).toEqual({
            from: null,
            to: null,
        })
        expect(rangeBounds('custom', NOW, '2026-13-01', '')).toEqual({
            from: null,
            to: null,
        })
        expect(
            auditServerFilters(
                {
                    ...baseState,
                    range: 'custom',
                    from: '2026-02-31',
                    to: '2026-11-02',
                },
                NOW
            )
        ).toEqual({
            to: new Date(
                new Date(2026, 10, 2).getTime() + 24 * 60 * 60 * 1000 - 1
            ).toISOString(),
        })
        expect(
            auditServerFilters(
                {
                    ...baseState,
                    range: 'custom',
                    from: '2026-13-01',
                    to: '2026-02-31',
                },
                NOW
            )
        ).toEqual({})
    })

    it('omits both bounds for an inverted custom range', () => {
        expect(
            auditServerFilters(
                {
                    ...baseState,
                    range: 'custom',
                    from: '2026-11-05',
                    to: '2026-11-01',
                },
                NOW
            )
        ).toEqual({})
    })

    it('lists only correlation fields that are present', () => {
        expect(
            auditCorrelationFields({
                correlationId: null,
                requestId: null,
                traceparent: null,
            })
        ).toEqual([])
        expect(
            auditCorrelationFields({
                correlationId: 'corr-1',
                requestId: 'req-1',
                traceparent: '00-abc-def-01',
            })
        ).toEqual([
            { label: 'Correlation id', value: 'corr-1' },
            { label: 'Request id', value: 'req-1' },
            { label: 'Traceparent', value: '00-abc-def-01' },
        ])
    })
})

describe('access review progress', () => {
    it('counts decisions, applied revokes and retryable failures', () => {
        expect(
            reviewProgress([
                { decision: 'keep', appliedAt: null, applyError: null },
                { decision: 'flag', appliedAt: null, applyError: null },
                {
                    decision: 'revoke',
                    appliedAt: '2026-12-09T00:00:00Z',
                    applyError: null,
                },
                {
                    decision: 'revoke',
                    appliedAt: null,
                    applyError: 'identity refused',
                },
                { decision: 'revoke', appliedAt: null, applyError: null },
                { decision: null, appliedAt: null, applyError: null },
            ])
        ).toEqual({
            total: 6,
            decided: 5,
            keep: 1,
            revoke: 3,
            flag: 1,
            undecided: 1,
            applied: 1,
            failed: 1,
            percent: 83,
        })
    })

    it('is 0 percent, not NaN, for an empty scope', () => {
        expect(reviewProgress([])).toMatchObject({
            total: 0,
            percent: 0,
            undecided: 0,
        })
    })
})

describe('access review dates and labels', () => {
    it('marks overdue only while the campaign is open', () => {
        const due = '2026-11-01T00:00:00Z'
        expect(reviewOverdue(due, 'active', NOW)).toBe(true)
        expect(reviewOverdue(due, 'completed', NOW)).toBe(false)
        expect(reviewOverdue(null, 'active', NOW)).toBe(false)
    })

    it('words recurrence, status and grant scope', () => {
        expect(recurrenceLabel('quarterly')).toBe('Every quarter')
        expect(reviewStatusLabel('active')).toBe('Active')
        expect(reviewCampaignScope('organization', null)).toBe(
            'Whole organization'
        )
        expect(reviewCampaignScope('project', 'p-1')).toBe('Project p-1')
        expect(
            reviewGrantLabel({
                grantKind: 'role_grant',
                grantSnapshot: { scope: 'project', scopeId: 'p-1' },
                grantRef: { scopeId: 'p-1' },
            })
        ).toBe('Project p-1')
        expect(reviewCampaignScope('role', null, 'release-manager')).toBe(
            'Role release-manager'
        )
        expect(reviewCampaignScope('role', null, null)).toBe('Role')
        expect(reviewCampaignScope('role', null)).toBe('Role')
        expect(
            reviewGrantLabel({
                grantKind: 'platform_role',
                grantSnapshot: {
                    scope: 'platform',
                    scopeId: null,
                    kind: 'platform_role',
                },
                grantRef: { scopeId: null },
            })
        ).toBe('Platform role')
    })

    it('names group grants by group name and project collaborators cleanly', () => {
        expect(
            reviewGrantLabel({
                grantKind: 'group_grant',
                grantSnapshot: {
                    scope: 'group',
                    scopeId: 'g-1',
                    groupName: 'Platform',
                },
                grantRef: { scopeId: 'g-1' },
            })
        ).toBe('Group Platform')
        expect(
            reviewGrantLabel({
                grantKind: 'group_grant',
                grantSnapshot: {
                    scope: 'group',
                    scopeId: 'g-1',
                    groupName: null,
                },
                grantRef: { scopeId: 'g-1' },
            })
        ).toBe('Group g-1')
        expect(
            reviewGrantLabel({
                grantKind: 'project_collaborator',
                grantSnapshot: { scope: 'project', scopeId: 'p-1' },
                grantRef: { scopeId: 'p-1' },
            })
        ).toBe('Project collaborator · p-1')
        expect(
            reviewGrantLabel({
                grantKind: 'project_collaborator',
                grantSnapshot: { scope: null, scopeId: null },
                grantRef: { scopeId: null },
            })
        ).toBe('Project collaborator')
    })

    it('only links real user subject ids, never synthetic role ids', () => {
        expect(isRealSubjectUserId('u-1')).toBe(true)
        expect(isRealSubjectUserId('role:owner')).toBe(false)
        expect(isRealSubjectUserId('')).toBe(false)
    })

    it('resolves assigned reviewers and marks unknown ids explicitly', () => {
        const directory = [
            {
                id: 'u1',
                name: 'Ada Lovelace',
                email: 'ada@example.com',
                role: 'admin',
                roleLabel: 'Admin',
            },
            {
                id: 'u2',
                name: 'Grace Hopper',
                email: 'grace@example.com',
                role: 'superAdmin',
                roleLabel: 'Super admin',
            },
        ]
        const resolved = reviewersOf(['u1', 'ghost'], directory)
        expect(resolved).toEqual([
            {
                id: 'u1',
                name: 'Ada Lovelace',
                email: 'ada@example.com',
                role: 'admin',
                roleLabel: 'Admin',
                known: true,
            },
            {
                id: 'ghost',
                name: 'ghost',
                email: null,
                role: null,
                roleLabel: null,
                known: false,
            },
        ])
        expect(reviewerLabel(resolved[0]!)).toBe(
            'Ada Lovelace · ada@example.com · Admin'
        )
        expect(reviewerLabel(resolved[1]!)).toBe('ghost (unknown)')
        expect(reviewersLabel(['u1', 'u2', 'ghost'], directory)).toBe(
            'Ada Lovelace · ada@example.com · Admin; Grace Hopper · grace@example.com · Super admin; ghost (unknown)'
        )
        expect(reviewersLabel([], directory)).toBe('No reviewers assigned')
    })

    it('says no recorded activity when the audit store has no event', () => {
        expect(reviewLastUsedLabel(null)).toBe('No recorded activity')
        expect(reviewLastUsedLabel('2026-12-01T10:30:00.000Z')).toBe(
            '2026-12-01T10:30:00.000Z'
        )
    })

    it('shows reviewer capability blocks from the directory', () => {
        expect(canAssignReviewer({ canReview: true })).toBe(true)
        expect(canAssignReviewer({ canReview: false })).toBe(false)
        expect(reviewerBlockedReason({ canReview: true })).toBeNull()
        expect(
            reviewerBlockedReason({
                canReview: false,
                reviewBlockedReason: 'Only owners and admins can review.',
            })
        ).toBe('Only owners and admins can review.')
        expect(
            reviewerBlockedReason({
                canReview: false,
                reviewBlockedReason: null,
            })
        ).toBe('This member cannot act as a reviewer.')
        expect(reviewerCapabilityLabel({ canReview: true })).toBe('Can review')
        expect(
            reviewerCapabilityLabel({
                canReview: false,
                reviewBlockedReason: 'Needs admin',
            })
        ).toBe('Needs admin')
        const reviewers = [
            {
                id: 'u1',
                name: 'Ada Lovelace',
                email: 'ada@example.com',
                role: 'admin',
                roleLabel: 'Admin',
                canReview: true,
                reviewBlockedReason: null,
            },
            {
                id: 'u2',
                name: 'Grace Hopper',
                email: 'grace@example.com',
                role: 'member',
                roleLabel: 'Member',
                canReview: false,
                reviewBlockedReason: 'Only owners and admins can review.',
            },
        ]
        expect(blockedReviewersOf(['u1', 'u2', 'ghost'], reviewers)).toEqual([
            {
                id: 'u2',
                name: 'Grace Hopper',
                reason: 'Only owners and admins can review.',
            },
        ])
    })

    it('words reminder persistence and refusal reasons honestly', () => {
        expect(reminderStatusLabel('sent')).toBe('Sent')
        expect(reminderStatusLabel('refused')).toBe('Refused')
        expect(reminderStatusLabel('pending')).toBe('pending')
        expect(
            reminderDependencyNote({
                status: 'refused',
                dependency: 'mail_transport_missing',
            })
        ).toBe('Missing dependency: mail_transport_missing')
        expect(
            reminderDependencyNote({ status: 'sent', dependency: null })
        ).toBe('No dependency recorded')
        expect(
            reminderRefusalReason({
                status: 'refused',
                reason: 'No mail transport is configured.',
                dependency: 'mail_transport_missing',
            })
        ).toBe('No mail transport is configured.')
        expect(
            reminderRefusalReason({
                status: 'refused',
                reason: '',
                dependency: 'mail_transport_missing',
            })
        ).toBe(
            'The reminder was refused because mail_transport_missing is missing.'
        )
        expect(
            reminderRefusalReason({
                status: 'sent',
                reason: 'accepted',
                dependency: null,
            })
        ).toBeNull()
    })
})

describe('api keys', () => {
    const keys = [
        { id: 'a', state: 'active', expiresAt: daysAgoFromNow(5) },
        { id: 'b', state: 'active', expiresAt: daysAgoFromNow(40) },
        { id: 'c', state: 'expired', expiresAt: daysAgoFromNow(2) },
        { id: 'd', state: 'active', expiresAt: null },
        { id: 'e', state: 'active', expiresAt: daysAgoFromNow(2) },
    ]

    function daysAgoFromNow(days: number): string {
        return new Date(
            NOW.getTime() + days * 24 * 60 * 60 * 1000
        ).toISOString()
    }

    it('lists active keys expiring within 14 days, soonest first', () => {
        expect(expiringSoon(keys, NOW).map((key) => key.id)).toEqual(['e', 'a'])
    })

    it('counts days until expiry', () => {
        expect(daysUntil(null, NOW)).toBeNull()
        expect(daysUntil(daysAgoFromNow(5), NOW)).toBe(5)
    })

    it('caps "never" at what the service allows', () => {
        const presets = expiryPresets(180)
        expect(presets.map((preset) => preset.value)).toEqual([
            '30',
            '90',
            'never',
        ])
        expect(presets.at(-1)).toMatchObject({ days: 180, capped: true })
    })
})

describe('describeRole', () => {
    it('describes standard roles in sentences', () => {
        for (const role of ['owner', 'maintainer', 'deployer', 'member']) {
            const sentences = describeRole(role)
            expect(sentences.length).toBeGreaterThan(1)
            expect(sentences.every((sentence) => sentence.endsWith('.'))).toBe(
                true
            )
        }
    })

    it('says so for an unknown role', () => {
        expect(describeRole('custom')[0]).toContain('custom')
    })
})
