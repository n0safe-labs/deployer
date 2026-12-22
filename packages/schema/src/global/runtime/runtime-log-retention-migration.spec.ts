import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeLogRetentionPolicies,
    runtimeLogRetentionRuns,
    runtimeLogRetentionState,
} from './runtime-log-retention'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0357_runtime_log_retention')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))
const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))
const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

describe('0357 runtime log retention migration', () => {
    it('ships in global order after 0352 with unique slots', () => {
        expect(migration).toBeDefined()
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0357_runtime_log_retention')).toBeGreaterThan(
            of('_0352_feature_flag_schedules')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates the three tables, indexes, checks and policy FK', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_log_retention_policies"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_log_retention_runs"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_log_retention_state"'
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runtime_log_retention_policies_scope_key_uidx" ON "runtime_log_retention_policies" ("scope_key")`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("policy_id") REFERENCES "runtime_log_retention_policies"("id") ON DELETE SET NULL`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "runtime_log_retention_runs_org_started_idx" ON "runtime_log_retention_runs" ("organization_id", "started_at" DESC)`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_log_retention_runs_trigger_check" CHECK ("trigger" IN ('manual', 'scheduled', 'dry_run'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_log_retention_runs_status_check" CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_log_retention_policies_limits_required_check" CHECK ("retention_days" IS NOT NULL OR "max_bytes" IS NOT NULL OR "max_entries" IS NOT NULL)`
        )
        expect(flat).toContain(
            `CONSTRAINT "runtime_log_retention_state_lease_check" CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL))`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(getTableConfig(runtimeLogRetentionPolicies).name).toBe(
            'runtime_log_retention_policies'
        )
        expect(getTableConfig(runtimeLogRetentionRuns).name).toBe(
            'runtime_log_retention_runs'
        )
        expect(getTableConfig(runtimeLogRetentionState).name).toBe(
            'runtime_log_retention_state'
        )
        expect(
            columnsOf(runtimeLogRetentionPolicies).map((column) => column.name)
        ).toEqual([
            'id',
            'organization_id',
            'project_id',
            'service_id',
            'scope_key',
            'name',
            'enabled',
            'retention_days',
            'max_bytes',
            'max_entries',
            'archive_before_delete',
            'row_version',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ])
        expect(
            columnsOf(runtimeLogRetentionRuns).map((column) => column.name)
        ).toEqual([
            'id',
            'policy_id',
            'organization_id',
            'project_id',
            'service_id',
            'scope_key',
            'trigger',
            'status',
            'dry_run',
            'cutoff',
            'eligible',
            'eligible_bytes',
            'deleted',
            'archived',
            'batches',
            'checkpoint',
            'error',
            'refusal_code',
            'dependency',
            'not_checked',
            'actor_id',
            'started_at',
            'finished_at',
        ])
        expect(
            columnsOf(runtimeLogRetentionState).map((column) => column.name)
        ).toEqual([
            'scope_key',
            'organization_id',
            'project_id',
            'service_id',
            'lease_owner',
            'lease_expires_at',
            'cursor_occurred_at',
            'cursor_id',
            'updated_at',
        ])
        expect(indexesOf(runtimeLogRetentionPolicies)).toEqual(
            expect.arrayContaining([
                {
                    name: 'runtime_log_retention_policies_scope_key_uidx',
                    unique: true,
                    columns: ['scope_key'],
                },
                {
                    name: 'runtime_log_retention_policies_org_updated_idx',
                    unique: false,
                    columns: ['organization_id', 'updated_at'],
                },
            ])
        )
        expect(indexesOf(runtimeLogRetentionRuns)).toEqual(
            expect.arrayContaining([
                {
                    name: 'runtime_log_retention_runs_org_started_idx',
                    unique: false,
                    columns: ['organization_id', 'started_at'],
                },
                {
                    name: 'runtime_log_retention_runs_policy_started_idx',
                    unique: false,
                    columns: ['policy_id', 'started_at'],
                },
                {
                    name: 'runtime_log_retention_runs_scope_started_idx',
                    unique: false,
                    columns: ['scope_key', 'started_at'],
                },
            ])
        )
        expect(indexesOf(runtimeLogRetentionState)).toEqual(
            expect.arrayContaining([
                {
                    name: 'runtime_log_retention_state_lease_expires_idx',
                    unique: false,
                    columns: ['lease_expires_at'],
                },
                {
                    name: 'runtime_log_retention_state_org_idx',
                    unique: false,
                    columns: ['organization_id'],
                },
            ])
        )
        expect(checksOf(runtimeLogRetentionPolicies)).toEqual(
            expect.arrayContaining([
                'runtime_log_retention_policies_scope_key_check',
                'runtime_log_retention_policies_retention_days_check',
                'runtime_log_retention_policies_max_bytes_check',
                'runtime_log_retention_policies_max_entries_check',
                'runtime_log_retention_policies_limits_required_check',
                'runtime_log_retention_policies_row_version_check',
            ])
        )
        expect(checksOf(runtimeLogRetentionRuns)).toEqual(
            expect.arrayContaining([
                'runtime_log_retention_runs_trigger_check',
                'runtime_log_retention_runs_status_check',
                'runtime_log_retention_runs_scope_key_check',
                'runtime_log_retention_runs_counts_check',
                'runtime_log_retention_runs_not_checked_array_check',
            ])
        )
        expect(checksOf(runtimeLogRetentionState)).toEqual(
            expect.arrayContaining([
                'runtime_log_retention_state_scope_key_check',
                'runtime_log_retention_state_lease_check',
                'runtime_log_retention_state_cursor_check',
            ])
        )
    })
})
