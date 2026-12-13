import { describe, expect, it } from 'vitest'

import {
    isPlanCurrent,
    isPlanStale,
    isStalePlanError,
    planChangeRows,
    planIssuesBySeverity,
    planSummary,
    type ManifestChange,
    type ManifestIssue,
    type ManifestPlan,
} from './manifest-plan'

function summary(
    overrides: Partial<ManifestPlan['summary']> = {}
): ManifestPlan['summary'] {
    return {
        create: 0,
        update: 0,
        unchanged: 0,
        remove: 0,
        manual: 0,
        errors: 0,
        ...overrides,
    }
}

function plan(overrides: Partial<ManifestPlan> = {}): ManifestPlan {
    return {
        manifestHash: 'manifest-hash',
        planHash: 'plan-hash',
        noop: false,
        summary: summary(),
        changes: [],
        issues: [],
        ...overrides,
    }
}

function change(overrides: Partial<ManifestChange> = {}): ManifestChange {
    return {
        entity: 'service',
        name: 'api',
        action: 'create',
        fields: [],
        ...overrides,
    }
}

function issue(overrides: Partial<ManifestIssue> = {}): ManifestIssue {
    return {
        path: 'services.api',
        message: 'Something to look at',
        severity: 'info',
        ...overrides,
    }
}

describe('planSummary', () => {
    it('names the non-zero counts in a fixed order', () => {
        expect(
            planSummary(
                summary({
                    create: 2,
                    update: 1,
                    unchanged: 3,
                    remove: 1,
                    manual: 2,
                    errors: 2,
                })
            )
        ).toBe('2 create, 1 update, 1 remove, 2 manual, 2 errors')
    })

    it('is "No changes" when nothing is created, updated, removed or manual', () => {
        expect(planSummary(summary())).toBe('No changes')
        expect(planSummary(summary({ unchanged: 4 }))).toBe('No changes')
    })

    it('keeps the error word singular for one', () => {
        expect(planSummary(summary({ errors: 1 }))).toBe('1 error')
    })
})

describe('isPlanCurrent', () => {
    it('requires a report and the exact text that was previewed', () => {
        const report = plan()
        expect(isPlanCurrent('a', report, 'a')).toBe(true)
        expect(isPlanCurrent('a', report, 'b')).toBe(false)
        expect(isPlanCurrent('a', undefined, 'a')).toBe(false)
        expect(isPlanCurrent(undefined, report, 'a')).toBe(false)
    })
})

describe('isPlanStale', () => {
    it('is only stale when a report exists for another text', () => {
        const report = plan()
        expect(isPlanStale('a', report, 'a')).toBe(false)
        expect(isPlanStale('a', report, 'b')).toBe(true)
        expect(isPlanStale('a', undefined, 'b')).toBe(false)
    })
})

describe('planChangeRows', () => {
    const changes: ManifestChange[] = [
        change({ entity: 'environment', name: 'production' }),
        change({
            action: 'update',
            fields: [
                { field: 'image', from: 'registry/api:old', to: 'api:new' },
                {
                    field: 'env.DATABASE_URL',
                    from: 'postgres://old-secret',
                    to: 'postgres://new-secret',
                },
            ],
        }),
        change({ entity: 'domain', name: 'api.example.com', action: 'remove' }),
        change({
            name: 'worker',
            action: 'manual',
            fields: [
                { field: 'env.STRIPE_KEY', from: null, to: 'sk_live_secret' },
            ],
        }),
        change({ entity: 'group', name: 'platform', action: 'unchanged' }),
    ]

    it('turns semantic changes into keyed rows', () => {
        const rows = planChangeRows(changes)
        expect(
            rows.map((row) => [row.key, row.action, row.entity, row.name])
        ).toEqual([
            ['environment:production', 'create', 'environment', 'production'],
            ['service:api', 'update', 'service', 'api'],
            ['domain:api.example.com', 'remove', 'domain', 'api.example.com'],
            ['service:worker', 'manual', 'service', 'worker'],
        ])
    })

    it('keeps field names and never the field values', () => {
        const rows = planChangeRows(changes)
        expect(rows[1]?.fields).toEqual(['image', 'env.DATABASE_URL'])
        const rendered = JSON.stringify(rows)
        expect(rendered).not.toContain('registry/api:old')
        expect(rendered).not.toContain('api:new')
        expect(rendered).not.toContain('postgres://old-secret')
        expect(rendered).not.toContain('postgres://new-secret')
        expect(rendered).not.toContain('sk_live_secret')
    })

    it('skips unchanged rows by default and includes them on request', () => {
        expect(planChangeRows(changes).map((row) => row.action)).not.toContain(
            'unchanged'
        )
        expect(
            planChangeRows(changes, { includeUnchanged: true }).map(
                (row) => row.action
            )
        ).toContain('unchanged')
    })
})

describe('planIssuesBySeverity', () => {
    it('splits issues without losing their order', () => {
        const issues = [
            issue({ path: 'a', severity: 'error' }),
            issue({ path: 'b', severity: 'warning' }),
            issue({ path: 'c', severity: 'info' }),
            issue({ path: 'd', severity: 'error' }),
        ]
        const split = planIssuesBySeverity(issues)
        expect(split.errors.map((entry) => entry.path)).toEqual(['a', 'd'])
        expect(split.warnings.map((entry) => entry.path)).toEqual(['b'])
        expect(split.infos.map((entry) => entry.path)).toEqual(['c'])
    })
})

describe('isStalePlanError', () => {
    it('recognises the refused plan hash in either oRPC shape', () => {
        expect(isStalePlanError({ code: 'CONFLICT' })).toBe(true)
        expect(isStalePlanError({ status: 409 })).toBe(true)
        expect(isStalePlanError({ data: { status: 409 } })).toBe(true)
        expect(isStalePlanError({ data: { code: 'CONFLICT' } })).toBe(true)
    })

    it('leaves other failures alone', () => {
        expect(isStalePlanError(new Error('nope'))).toBe(false)
        expect(isStalePlanError(null)).toBe(false)
        expect(isStalePlanError({ code: 'NOT_FOUND' })).toBe(false)
    })
})
