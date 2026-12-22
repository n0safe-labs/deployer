import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    projectConfigRestorePoints,
    projectConfigSnapshots,
} from './project-snapshot'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const name = '20261216023300_0392_project_time_machine'
const migration = migrations.find((candidate) => candidate.name === name)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

describe('I05-5 0392 project time machine migration', () => {
    it('ships as a committed idempotent migration after 0384', () => {
        expect(migration).toBeDefined()
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        expect(
            names.findIndex((entry) =>
                entry.endsWith('_0384_audit_org_attribution')
            )
        ).toBeLessThan(names.indexOf(name))
    })

    it('creates both project-owned tables idempotently', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "project_config_snapshots"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "project_config_restore_points"'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"snapshot" jsonb NOT NULL')
        expect(flat).toContain('"snapshot_hash" text NOT NULL')
        expect(flat).toContain('"requested_by" text NOT NULL')
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "project_config_snapshots_org_project_idx"'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "project_config_restore_points_org_project_idx"'
        )
        expect(flat).toContain(
            `CONSTRAINT "project_config_snapshots_source_check" CHECK ("source" IN ('manual', 'scheduled', 'config_write', 'restore', 'pre_restore'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "project_config_restore_points_status_check" CHECK ("status" IN ('planned', 'previewed', 'running', 'completed', 'failed', 'rolled_back'))`
        )
    })

    it('mirrors every column, index and check in the Drizzle tables', () => {
        for (const table of [
            projectConfigSnapshots,
            projectConfigRestorePoints,
        ]) {
            const config = getTableConfig(table)
            const sql = raw
            for (const column of config.columns) {
                expect(sql).toContain(`"${column.name}"`)
            }
            for (const index of config.indexes) {
                const indexName = index.config.name
                expect(indexName).toBeDefined()
                expect(sql).toContain(`"${String(indexName)}"`)
            }
            for (const check of config.checks) {
                expect(sql).toContain(`"${check.name}"`)
            }
        }
    })
})
