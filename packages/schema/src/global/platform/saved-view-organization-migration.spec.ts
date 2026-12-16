import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { savedViews } from './saved-view'

/**
 * 0302 saved-view organization scope: the migration SQL and the Drizzle table
 * declaration must agree. No Postgres runs here, so the migration text is the
 * artifact under test (the same style as the tenancy migration spec).
 */

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

describe('0302 saved_view_organization_scope migration', () => {
    const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith('_0302_saved_view_organization_scope')
    )
    const sql = migration ? readFileSync(migration.sqlPath, 'utf8') : ''
    const table = getTableConfig(savedViews)

    it('ships one idempotent migration in slot 0302', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe(
            '20261216010300_0302_saved_view_organization_scope'
        )
        expect(sql).toContain('ADD COLUMN IF NOT EXISTS "organization_id" text')
        expect(sql).toContain('DROP CONSTRAINT IF EXISTS')
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('adds the organization FK with cascade and widens both checks', () => {
        const compact = flat(sql)
        expect(compact).toContain(
            'FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE'
        )
        expect(compact).toContain(
            `CHECK ("scope" IN ('user', 'project', 'organization'))`
        )
        expect(compact).toContain(
            `"scope" = 'project' AND "project_id" IS NOT NULL AND "organization_id" IS NULL`
        )
        expect(compact).toContain(
            `"scope" = 'organization' AND "organization_id" IS NOT NULL AND "project_id" IS NULL`
        )
        expect(compact).toContain(
            `"scope" = 'user' AND "project_id" IS NULL AND "organization_id" IS NULL`
        )
    })

    it('creates the organization unique and screen indexes', () => {
        const compact = flat(sql)
        expect(compact).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "saved_views_organization_screen_name_uidx" ON "saved_views" ("organization_id", "screen", "name") WHERE "scope" = \'organization\''
        )
        expect(compact).toContain(
            'CREATE INDEX IF NOT EXISTS "saved_views_organization_screen_idx" ON "saved_views" ("organization_id", "screen")'
        )
    })

    it('declares the same column, indexes and checks in Drizzle', () => {
        const organizationColumn = table.columns.find(
            (column) => column.name === 'organization_id'
        )
        expect(organizationColumn).toBeDefined()
        expect(organizationColumn?.notNull).toBe(false)

        const indexNames = table.indexes.map((index) => index.config.name)
        expect(indexNames).toContain(
            'saved_views_organization_screen_name_uidx'
        )
        expect(indexNames).toContain('saved_views_organization_screen_idx')

        const checkNames = table.checks.map((check) => check.name)
        expect(checkNames).toContain('saved_views_scope_check')
        expect(checkNames).toContain('saved_views_scope_project_check')
    })
})
