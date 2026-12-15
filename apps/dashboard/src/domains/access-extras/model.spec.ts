import { describe, expect, it } from 'vitest'

import {
    actionGroupOf,
    auditToCsv,
    auditToJson,
    buildDirectory,
    csvCell,
    daysUntil,
    describeRole,
    expiringSoon,
    expiryPresets,
    filterAudit,
    isRealSubjectUserId,
    parseSavedFilters,
    rangeBounds,
    resolveActor,
    resolveTarget,
    resourceOf,
    recurrenceLabel,
    reviewerLabel,
    reviewersLabel,
    reviewersOf,
    reviewCampaignScope,
    reviewGrantLabel,
    reviewLastUsedLabel,
    reviewOverdue,
    reviewProgress,
    reviewStatusLabel,
    upsertSavedFilter,
    type AuditExportRow,
} from './model'

const NOW = new Date('2026-11-25T12:00:00Z')
const directory = buildDirectory([
    { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' },
])

function daysAgo(days: number): string {
    return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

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

describe('rangeBounds and filterAudit', () => {
    const rows = [
        {
            action: 'role-change',
            result: 'success' as const,
            createdAt: daysAgo(1),
        },
        {
            action: 'api-key-revoke',
            result: 'refused' as const,
            createdAt: daysAgo(10),
        },
        {
            action: 'user-login',
            result: 'success' as const,
            createdAt: daysAgo(40),
        },
    ]

    it('has no bounds for any time', () => {
        expect(rangeBounds('any', NOW)).toEqual({ from: null, to: null })
    })

    it('keeps rows inside a 30 day preset', () => {
        const kept = filterAudit(rows, {
            group: 'all',
            resource: 'all',
            outcome: 'all',
            bounds: rangeBounds('30d', NOW),
        })
        expect(kept).toHaveLength(2)
    })

    it('combines outcome and resource', () => {
        const kept = filterAudit(rows, {
            group: 'all',
            resource: 'keys',
            outcome: 'refused',
            bounds: { from: null, to: null },
        })
        expect(kept.map((row) => row.action)).toEqual(['api-key-revoke'])
    })

    it('reads custom days as inclusive and ignores garbage', () => {
        const bounds = rangeBounds('custom', NOW, '2026-11-01', '2026-11-02')
        expect(bounds.to).toBeGreaterThan(bounds.from ?? 0)
        expect(rangeBounds('custom', NOW, 'nope', '')).toEqual({
            from: null,
            to: null,
        })
    })
})

describe('saved filters', () => {
    it('drops malformed storage instead of throwing', () => {
        expect(parseSavedFilters(null)).toEqual([])
        expect(parseSavedFilters('{not json')).toEqual([])
        expect(parseSavedFilters('{"a":1}')).toEqual([])
    })

    it('repairs unknown option values and replaces by name', () => {
        const raw = JSON.stringify([
            { name: 'Refusals', values: { outcome: 'bogus', action: 'x' } },
        ])
        const list = parseSavedFilters(raw)
        expect(list[0]?.values.outcome).toBe('all')
        expect(list[0]?.values.action).toBe('x')
        const next = upsertSavedFilter(list, {
            name: 'refusals',
            values: list[0]!.values,
        })
        expect(next).toHaveLength(1)
    })
})

describe('csv and json export', () => {
    const row: AuditExportRow = {
        id: 7,
        action: 'role-change',
        sentence: 'Ada said "hi", then left',
        actor: { kind: 'user', id: 'u1', label: 'User u1' },
        targetId: null,
        result: 'success',
        ip: null,
        userAgent: null,
        detail: [
            { key: 'role', value: 'admin', redacted: false },
            { key: 'token', value: null, redacted: true },
        ],
        createdAt: '2026-11-24T10:00:00.000Z',
    }

    it('escapes quotes and commas', () => {
        expect(csvCell('a,b')).toBe('"a,b"')
        expect(csvCell('say "x"')).toBe('"say ""x"""')
        expect(csvCell(null)).toBe('')
    })

    it('defuses spreadsheet formulas', () => {
        expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    })

    it('writes a header, resolved names and hidden detail', () => {
        const csv = auditToCsv([row], directory)
        const [header, line] = csv.split('\n')
        expect(header).toContain('actor_id')
        expect(line).toContain('Ada Lovelace')
        expect(line).toContain('[hidden]')
        expect(line).not.toContain('User u1')
    })

    it('writes JSON with the resolved actor', () => {
        const parsed: unknown = JSON.parse(auditToJson([row], directory))
        expect(parsed).toMatchObject([
            { actor: { name: 'Ada Lovelace' }, detail: { token: '[hidden]' } },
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
