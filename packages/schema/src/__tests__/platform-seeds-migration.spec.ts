import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '../migrations'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

describe('platform service default seeds migration', () => {
    const migrations = listServiceMigrations('platform')
    const baseline = migrations.find((migration) =>
        migration.name.endsWith('_0000_baseline')
    )
    const seeds = migrations.find((migration) =>
        migration.name.endsWith('_0001_platform_seeds')
    )
    const read = (sqlPath: string): string => readFileSync(sqlPath, 'utf8')
    const baselineSql = baseline === undefined ? '' : read(baseline.sqlPath)
    const seedsSql = seeds === undefined ? '' : read(seeds.sqlPath)
    const allSql = migrations
        .map((migration) => read(migration.sqlPath))
        .join('\n')

    it('ships the seeds as a separate migration after the baseline', () => {
        expect(baseline).toBeDefined()
        expect(seeds).toBeDefined()
        expect(seeds!.name).toBe('20261221000000_0001_platform_seeds')
        expect(seeds!.millis).toBeGreaterThan(baseline!.millis)
        expect(migrations.map((migration) => migration.name)).toEqual(
            [...migrations.map((migration) => migration.name)].sort((a, b) =>
                a.localeCompare(b)
            )
        )
    })

    it('seeds the four platform plans with idempotent conflict handling', () => {
        const sql = flat(seedsSql)
        expect(sql).toContain(
            'INSERT INTO "platform_plans" ("id", "name", "description", "seats", "projects", "services", "concurrency", "deploys_per_month", "storage_bytes") VALUES'
        )
        expect(sql).toContain(
            "('free', 'Free', 'The default plan for every project created without one.', 50, 100, 20, 3, 1000, 10737418240)"
        )
        expect(sql).toContain(
            "('starter', 'Starter', 'For a small team running a few production services.', 100, 250, 50, 5, 5000, 107374182400)"
        )
        expect(sql).toContain(
            "('team', 'Team', 'For an engineering team with many projects and previews.', 250, 1000, 200, 10, 25000, 536870912000)"
        )
        expect(sql).toContain(
            "('enterprise', 'Enterprise', 'For a large installation with dedicated capacity.', 1000, 5000, 500, 50, 250000, 5497558138880)"
        )
        expect(sql).toContain('ON CONFLICT ("id") DO NOTHING')
    })

    it('seeds the three retention policies with idempotent conflict handling', () => {
        const sql = flat(seedsSql)
        expect(sql).toContain(
            'INSERT INTO "retention_policies" ("scope", "enabled", "retention_days", "max_rows", "updated_by") VALUES'
        )
        expect(sql).toContain(
            "('platform_audit', true, 365, NULL, 'system')"
        )
        expect(sql).toContain("('auth_audit', true, 365, NULL, 'system')")
        expect(sql).toContain(
            "('runtime_logs', true, 7, 200000, 'system')"
        )
        expect(sql).toContain('ON CONFLICT ("scope") DO NOTHING')
    })

    it('seeds the default tenant app_config row from a literal, not organization', () => {
        const sql = flat(seedsSql)
        expect(sql).toContain(
            'INSERT INTO "app_config" ("key", "value", "description") VALUES'
        )
        expect(sql).toContain("'tenant.default_organization_id'")
        expect(sql).toContain(
            `'"00000000-0000-0000-0000-000000000001"'`
        )
        expect(sql).toContain(
            "'The organization legacy rows were backfilled into (B01 tenancy).'"
        )
        expect(sql).toContain('ON CONFLICT ("key") DO NOTHING')
        expect(sql).not.toMatch(/FROM "organization"/i)
    })

    it('keeps the baseline free of seed rows and guards every seed INSERT', () => {
        expect(baselineSql).not.toContain('INSERT INTO "platform_plans"')
        expect(baselineSql).not.toContain('INSERT INTO "retention_policies"')
        expect(baselineSql).not.toContain('INSERT INTO "app_config"')

        const seedStatements = seedsSql
            .split('--> statement-breakpoint')
            .map((statement) =>
                statement
                    .split('\n')
                    .filter((line) => !line.trimStart().startsWith('--'))
                    .join('\n')
                    .trim()
            )
            .filter((statement) => statement.length > 0)
        expect(seedStatements).toHaveLength(3)
        for (const statement of seedStatements) {
            expect(statement).toMatch(/^INSERT INTO "/)
            expect(statement).toMatch(/ON CONFLICT \("[a-z_]+"\) DO NOTHING;$/)
        }
        expect(allSql.match(/INSERT INTO "/g)).toHaveLength(3)
    })
})
