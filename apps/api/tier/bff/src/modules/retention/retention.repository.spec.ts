import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { runtimeLogRetentionExclusionConditions } from './retention.repository'

const dialect = new PgDialect()

function compile(
    exclusion: Parameters<
        typeof runtimeLogRetentionExclusionConditions
    >[0][number]
) {
    const [condition] = runtimeLogRetentionExclusionConditions([exclusion])
    if (condition === undefined)
        throw new Error('expected an exclusion condition')
    return dialect.sqlToQuery(condition)
}

describe('runtime log retention exclusion SQL', () => {
    it('uses null-safe IS DISTINCT FROM for project exclusions', () => {
        const compiled = compile({
            kind: 'project',
            projectId: '11111111-1111-4111-8111-111111111111',
        })
        expect(compiled.sql).toMatch(/is distinct from/i)
        expect(compiled.sql).toContain('project_id')
        expect(compiled.sql).not.toMatch(/\bnot\b/i)
        expect(compiled.params).toEqual([
            '11111111-1111-4111-8111-111111111111',
        ])
    })

    it('uses null-safe IS DISTINCT FROM for service-only and service+project exclusions', () => {
        const serviceOnly = compile({
            kind: 'service',
            serviceId: '33333333-3333-4333-8333-333333333333',
            projectId: null,
        })
        expect(serviceOnly.sql).toMatch(/is distinct from/i)
        expect(serviceOnly.sql).toContain('service_id')
        expect(serviceOnly.sql).not.toContain('project_id')
        expect(serviceOnly.params).toEqual([
            '33333333-3333-4333-8333-333333333333',
        ])

        const withProject = compile({
            kind: 'service',
            serviceId: '33333333-3333-4333-8333-333333333333',
            projectId: '11111111-1111-4111-8111-111111111111',
        })
        expect(withProject.sql).toMatch(/is distinct from/i)
        expect(withProject.sql).toContain('service_id')
        expect(withProject.sql).toContain('project_id')
        expect(withProject.sql).toMatch(/\bor\b/i)
        expect(withProject.params).toEqual([
            '33333333-3333-4333-8333-333333333333',
            '11111111-1111-4111-8111-111111111111',
        ])
    })
})
