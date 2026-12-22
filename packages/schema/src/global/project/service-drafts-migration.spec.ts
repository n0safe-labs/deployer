import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { services } from './deployment'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0351_service_drafts')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columns = getTableConfig(services).columns.map((column) => ({
    name: column.name,
    notNull: column.notNull,
    hasDefault: column.hasDefault,
}))
const checks = getTableConfig(services).checks.map((entry) => entry.name)
const indexes = getTableConfig(services).indexes.map(
    (index) => index.config.name
)

describe('0351 service drafts migration', () => {
    it('ships in global migration order after the prior wave migrations', () => {
        expect(migration).toBeDefined()
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const base = names.findIndex((name) =>
            name.endsWith('_0346_approval_action_binding')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0351_service_drafts')
        )
        expect(base).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(base)
    })

    it('adds idempotent columns, checks and the tenant index', () => {
        expect(flat).toContain(
            `ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "state" text DEFAULT 'active' NOT NULL`
        )
        expect(flat).toContain(
            `ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL`
        )
        expect(flat).toContain(
            `ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "setup" jsonb`
        )
        expect(flat).toContain(
            `ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "created_by" text`
        )
        expect(flat).toContain(`CHECK ("state" IN ('active', 'draft'))`)
        expect(flat).toContain(`CHECK ("revision" >= 1)`)
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "services_org_project_state_idx" ON "services" ("organization_id", "project_id", "state")`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL`
        )
    })

    it('mirrors columns, checks and index on the Drizzle services table', () => {
        expect(columns).toContainEqual({
            name: 'state',
            notNull: true,
            hasDefault: true,
        })
        expect(columns).toContainEqual({
            name: 'revision',
            notNull: true,
            hasDefault: true,
        })
        expect(columns).toContainEqual({
            name: 'setup',
            notNull: false,
            hasDefault: false,
        })
        expect(columns).toContainEqual({
            name: 'created_by',
            notNull: false,
            hasDefault: false,
        })
        expect(checks).toContain('services_state_check')
        expect(checks).toContain('services_revision_check')
        expect(indexes).toContain('services_org_project_state_idx')
    })
})
