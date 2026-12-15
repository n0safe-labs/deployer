import { describe, expect, it } from 'vitest'

import {
    accessReviewCreateBodySchema,
    type AccessReviewCampaign,
    type AccessReviewItem,
} from '@deployer/bff-contracts'

import {
    canonicalJson,
    compareReviewItems,
    exportCampaignOf,
    grantKeyOf,
    isOverdue,
    nextOccurrence,
    prettyCanonicalJson,
    reviewCounts,
    reviewExportCsv,
    reviewExportHash,
    sha256Hex,
} from './access-review.rules'

const NOW = new Date('2026-12-10T12:00:00.000Z')

const grantRef = {
    organizationId: 'org-1',
    role: 'admin',
    scopeType: 'platform' as const,
    scopeId: null,
    grantId: 'grant-1',
}

const item = (overrides: Partial<AccessReviewItem> = {}): AccessReviewItem => ({
    id: 'item-1',
    campaignId: 'campaign-1',
    subjectUserId: 'u-1',
    subjectLabel: 'Ada Lovelace',
    grantKind: 'role_grant',
    grantRef,
    grantSnapshot: {
        kind: 'role_grant',
        role: 'admin',
        roleLabel: 'Admin',
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        scope: 'platform',
        scopeId: null,
        groupName: null,
        effect: 'allow',
        source: 'authz',
        lastUsedAt: null,
        revocable: true,
        revokeBlockedReason: null,
    },
    grantKey: 'key-1',
    decision: 'keep',
    decidedBy: 'u-admin',
    decidedAt: '2026-12-09T10:00:00.000Z',
    note: null,
    appliedAt: null,
    applyError: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
})

const campaign: AccessReviewCampaign = {
    id: 'campaign-1',
    organizationId: 'org-1',
    name: 'Q4 owners',
    scope: 'organization',
    projectId: null,
    roleId: null,
    roleName: null,
    status: 'completed',
    recurrence: 'monthly',
    dueAt: '2026-12-31T09:00:00.000Z',
    reviewerUserIds: [],
    createdBy: 'u-admin',
    startedAt: '2026-12-01T09:00:00.000Z',
    completedAt: '2026-12-10T11:00:00.000Z',
    previousCampaignId: null,
    nextDueAt: '2027-01-31T09:00:00.000Z',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-10T11:00:00.000Z',
    overdue: false,
    counts: reviewCounts([item()]),
}

describe('reviewCounts', () => {
    it('counts decisions, applied revokes and failed attempts separately', () => {
        const counts = reviewCounts([
            item({ decision: 'keep' }),
            item({ decision: 'flag' }),
            item({ decision: 'revoke', appliedAt: '2026-12-10T00:00:00Z' }),
            item({ decision: 'revoke', applyError: 'identity refused' }),
            item({ decision: 'revoke' }),
            item({ decision: null }),
        ])
        expect(counts).toEqual({
            total: 6,
            decided: 5,
            keep: 1,
            revoke: 3,
            flag: 1,
            undecided: 1,
            applied: 1,
            failed: 1,
        })
    })

    it('does not count an undecided item as a failed revoke', () => {
        expect(reviewCounts([item({ decision: null })])).toMatchObject({
            undecided: 1,
            failed: 0,
        })
    })
})

describe('nextOccurrence', () => {
    it('clamps 31 January to the end of February in a non-leap year', () => {
        const next = nextOccurrence(
            new Date('2026-01-31T09:15:00.000Z'),
            'monthly'
        )
        expect(next?.toISOString()).toBe('2026-02-28T09:15:00.000Z')
    })

    it('clamps 31 January to 29 February in a leap year', () => {
        const next = nextOccurrence(
            new Date('2028-01-31T09:15:00.000Z'),
            'monthly'
        )
        expect(next?.toISOString()).toBe('2028-02-29T09:15:00.000Z')
    })

    it('clamps a quarterly cycle across a short month', () => {
        const next = nextOccurrence(
            new Date('2026-11-30T23:00:00.000Z'),
            'quarterly'
        )
        expect(next?.toISOString()).toBe('2027-02-28T23:00:00.000Z')
    })

    it('clamps 29 February on the next annual cycle', () => {
        const next = nextOccurrence(
            new Date('2028-02-29T08:00:00.000Z'),
            'annual'
        )
        expect(next?.toISOString()).toBe('2029-02-28T08:00:00.000Z')
    })

    it('returns null for a one-off campaign', () => {
        expect(nextOccurrence(NOW, 'none')).toBeNull()
    })
})

describe('isOverdue', () => {
    it('is overdue only while the campaign is still open', () => {
        const due = '2026-12-09T00:00:00.000Z'
        expect(isOverdue(due, 'active', NOW)).toBe(true)
        expect(isOverdue(due, 'draft', NOW)).toBe(true)
        expect(isOverdue(due, 'completed', NOW)).toBe(false)
        expect(isOverdue(due, 'cancelled', NOW)).toBe(false)
        expect(isOverdue('2026-12-11T00:00:00.000Z', 'active', NOW)).toBe(false)
        expect(isOverdue(null, 'active', NOW)).toBe(false)
    })
})

describe('grantKeyOf', () => {
    it('is stable across key order, and different for a different kind', () => {
        const reordered = {
            grantId: 'grant-1',
            scopeId: null,
            scopeType: 'platform' as const,
            role: 'admin',
            organizationId: 'org-1',
        }
        expect(grantKeyOf('role_grant', grantRef)).toBe(
            grantKeyOf('role_grant', reordered)
        )
        expect(grantKeyOf('role_grant', grantRef)).not.toBe(
            grantKeyOf('organization_member', grantRef)
        )
    })

    it('changes when a grant identifier changes', () => {
        expect(
            grantKeyOf('role_grant', { ...grantRef, grantId: 'grant-2' })
        ).not.toBe(grantKeyOf('role_grant', grantRef))
    })

    it('keeps project collaborator and group grant kinds distinct', () => {
        const collaboratorRef = {
            ...grantRef,
            role: 'maintainer',
            scopeType: 'project' as const,
            scopeId: 'project-1',
            grantId: 'collab-1',
        }
        const groupRef = {
            ...grantRef,
            role: 'maintainer',
            scopeType: 'group' as const,
            scopeId: 'group-1',
            grantId: 'group-grant-1',
        }
        expect(grantKeyOf('project_collaborator', collaboratorRef)).not.toBe(
            grantKeyOf('group_grant', groupRef)
        )
        expect(grantKeyOf('organization_member', collaboratorRef)).not.toBe(
            grantKeyOf('role_grant', collaboratorRef)
        )
    })

    it('keeps a platform_role holder apart from a role_grant for the same person', () => {
        // Both rows are legitimate reviewable facts: the assignment can be revoked, the
        // platform role cannot, and the keys must differ so neither dedupes the other away.
        const platformRef = {
            organizationId: 'org-1',
            role: 'admin',
            scopeType: 'platform' as const,
            scopeId: null,
            grantId: null,
        }
        expect(grantKeyOf('platform_role', platformRef, 'u-1')).not.toBe(
            grantKeyOf('role_grant', grantRef)
        )
        // Two platform holders share one ref; the subject is what keeps their keys apart.
        expect(grantKeyOf('platform_role', platformRef, 'u-1')).not.toBe(
            grantKeyOf('platform_role', platformRef, 'u-2')
        )
        expect(grantKeyOf('platform_role', platformRef, 'u-1')).toBe(
            grantKeyOf('platform_role', platformRef, 'u-1')
        )
    })
})

describe('accessReviewCreateBodySchema scope rules', () => {
    const base = {
        name: 'Q1 owners',
        recurrence: 'none' as const,
        reviewerUserIds: ['u-admin'],
    }

    it('requires projectId for a project review and roleId for a role review', () => {
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'project',
            }).success
        ).toBe(false)
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'role',
            }).success
        ).toBe(false)
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'role',
                roleId: null,
            }).success
        ).toBe(false)
    })

    it('refuses a role review that also names a project', () => {
        const parsed = accessReviewCreateBodySchema.safeParse({
            ...base,
            scope: 'role',
            roleId: 'role-1',
            projectId: 'project-1',
        })
        expect(parsed.success).toBe(false)
    })

    it('requires at least one reviewer and never defaults an empty list', () => {
        expect(
            accessReviewCreateBodySchema.safeParse({
                name: 'No reviewers',
                recurrence: 'none',
                scope: 'organization',
            }).success
        ).toBe(false)
        expect(
            accessReviewCreateBodySchema.safeParse({
                name: 'No reviewers',
                recurrence: 'none',
                scope: 'organization',
                reviewerUserIds: [],
            }).success
        ).toBe(false)
    })

    it('accepts each scope on its own terms', () => {
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'organization',
            }).success
        ).toBe(true)
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'project',
                projectId: 'project-1',
            }).success
        ).toBe(true)
        expect(
            accessReviewCreateBodySchema.safeParse({
                ...base,
                scope: 'role',
                roleId: 'role-1',
            }).success
        ).toBe(true)
    })
})

describe('canonical JSON and evidence hash', () => {
    it('sorts keys at every level and ignores their insertion order', () => {
        expect(canonicalJson({ b: 2, a: { d: 4, c: 3 } })).toBe(
            '{"a":{"c":3,"d":4},"b":2}'
        )
        expect(canonicalJson([{ b: 1, a: 2 }])).toBe('[{"a":2,"b":1}]')
    })

    it('pretty output is the same value with indentation', () => {
        expect(JSON.parse(prettyCanonicalJson({ b: 1, a: 2 }))).toEqual({
            a: 2,
            b: 1,
        })
    })

    it('hashes the same evidence identically when object keys are reordered', () => {
        const first = {
            campaign: exportCampaignOf(campaign),
            items: [item({ grantKey: 'b' }), item({ grantKey: 'a' })],
        }
        const second = {
            items: [item({ grantKey: 'b' }), item({ grantKey: 'a' })],
            campaign: {
                ...exportCampaignOf(campaign),
                counts: { ...campaign.counts },
            },
        }
        expect(reviewExportHash(first)).toBe(reviewExportHash(second))
        expect(reviewExportHash(first)).toBe(sha256Hex(canonicalJson(first)))
    })

    it('changes when a decision changes', () => {
        const before = {
            campaign: exportCampaignOf(campaign),
            items: [item({ decision: 'keep' })],
        }
        const after = {
            campaign: exportCampaignOf(campaign),
            items: [item({ decision: 'revoke' })],
        }
        expect(reviewExportHash(before)).not.toBe(reviewExportHash(after))
    })
})

describe('reviewExportCsv', () => {
    it('sorts items deterministically and escapes a comma', () => {
        const csv = reviewExportCsv(
            {
                campaign: exportCampaignOf(campaign),
                items: [
                    item({
                        id: 'i-2',
                        subjectLabel: 'Zoe, the second',
                        grantKey: 'b',
                    }),
                    item({ id: 'i-1', subjectLabel: 'Ada', grantKey: 'a' }),
                ],
            },
            'hash-1'
        )
        const lines = csv.trimEnd().split('\n')
        expect(lines).toHaveLength(3)
        expect(lines[1]).toContain('i-1')
        expect(lines[2]).toContain('"Zoe, the second"')
        expect(lines[2]).toContain('i-2')
        expect(lines[0]).toContain('campaign_id')
    })

    it('carries last_used_at and revocable as columns, and the campaign role in the evidence', () => {
        const roleCampaign: AccessReviewCampaign = {
            ...campaign,
            scope: 'role',
            roleId: 'role-1',
            roleName: 'release-manager',
        }
        expect(exportCampaignOf(roleCampaign)).toMatchObject({
            scope: 'role',
            roleId: 'role-1',
            roleName: 'release-manager',
        })
        const busy = item({
            grantSnapshot: {
                ...item().grantSnapshot,
                kind: 'platform_role',
                source: 'user.role',
                lastUsedAt: '2026-12-01T10:00:00.000Z',
                revocable: false,
                revokeBlockedReason: 'change it on the person screen',
            },
        })
        const csv = reviewExportCsv(
            { campaign: exportCampaignOf(roleCampaign), items: [busy] },
            'hash-1'
        )
        const [header, row] = csv.trimEnd().split('\n')
        expect(header).toContain('last_used_at')
        expect(header).toContain('revocable')
        expect(header).toContain('group_name')
        expect(row).toContain('2026-12-01T10:00:00.000Z')
        expect(row).toContain('false')
    })

    it('never changes row order between two calls', () => {
        const items = [
            item({ id: 'i-2', subjectLabel: 'B', grantKey: 'b' }),
            item({ id: 'i-1', subjectLabel: 'A', grantKey: 'a' }),
        ]
        expect(
            reviewExportCsv(
                { campaign: exportCampaignOf(campaign), items },
                'hash-1'
            )
        ).toBe(
            reviewExportCsv(
                {
                    campaign: exportCampaignOf(campaign),
                    items: [...items].reverse(),
                },
                'hash-1'
            )
        )
    })
})

describe('compareReviewItems', () => {
    it('orders by subject label, then grant key', () => {
        const rows = [
            { subjectLabel: 'B', grantKey: 'a' },
            { subjectLabel: 'A', grantKey: 'z' },
            { subjectLabel: 'A', grantKey: 'a' },
        ].sort(compareReviewItems)
        expect(rows).toEqual([
            { subjectLabel: 'A', grantKey: 'a' },
            { subjectLabel: 'A', grantKey: 'z' },
            { subjectLabel: 'B', grantKey: 'a' },
        ])
    })
})
