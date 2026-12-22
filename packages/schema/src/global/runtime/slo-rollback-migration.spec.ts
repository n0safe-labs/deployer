import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { sloRollbackActions, sloRollbackPolicies } from './slo-rollback'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0388_slo_rollback')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0388 SLO rollback migration', () => {
    it('ships in the global chain at slot 0388 with idempotent DDL', () => {
        expect(migration?.name).toBe('20261216022900_0388_slo_rollback')
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const before = names.findIndex((name) =>
            name.endsWith('_0384_audit_org_attribution')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0388_slo_rollback')
        )
        expect(before).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(before)
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates policies and actions matching the Drizzle table definitions', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "slo_rollback_policies"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "slo_rollback_actions"'
        )
        for (const table of [sloRollbackPolicies, sloRollbackActions]) {
            const config = getTableConfig(table)
            for (const column of columnsOf(table)) {
                expect(flat).toContain(`"${column.name}"`)
            }
            for (const checkName of checkNamesOf(table)) {
                expect(flat).toContain(`"${checkName}"`)
            }
            for (const indexName of indexNamesOf(table)) {
                expect(indexName).toBeDefined()
                expect(flat).toContain(`"${String(indexName)}"`)
            }
            expect(config.name.length).toBeGreaterThan(0)
        }
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "slo_rollback_actions_one_per_deployment_uidx" ON "slo_rollback_actions" ("organization_id", "from_deployment_id") WHERE "rollback_attempt" = true AND "from_deployment_id" IS NOT NULL'
        )
        expect(flat).toContain(
            'CONSTRAINT "slo_rollback_policies_max_rollbacks_check" CHECK ("max_rollbacks_per_deployment" = 1)'
        )
        expect(flat).toContain(
            "CONSTRAINT \"slo_rollback_actions_status_check\" CHECK (\"status\" IN ('disabled', 'insufficient_data', 'min_requests_not_met', 'no_breach', 'cooldown_active', 'max_rollbacks_reached', 'no_rollback_target', 'rollback_claimed', 'rollback_queued', 'rollback_refused', 'rollback_failed'))"
        )
    })
})
