import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    fleetDriftActions,
    fleetDriftPolicies,
    fleetDriftReports,
} from './drift-reconciliation'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0390_drift_reconciliation')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const tables = [
    fleetDriftPolicies,
    fleetDriftReports,
    fleetDriftActions,
] as const

const columnNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => column.name)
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

describe('0390 fleet drift reconciliation migration', () => {
    it('ships in global order at slot 0390 with unique migration names', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe('20261216023100_0390_drift_reconciliation')
        expect(raw).toContain('--> statement-breakpoint')
        expect(raw).toContain('CREATE TABLE IF NOT EXISTS')
        expect(raw).toContain('CREATE INDEX IF NOT EXISTS')
        expect(raw).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0390_drift_reconciliation')).toBeGreaterThan(
            of('_0384_audit_org_attribution')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates policies, reports and actions with their constraints', () => {
        for (const table of [
            'fleet_drift_policies',
            'fleet_drift_reports',
            'fleet_drift_actions',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
        }
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_policies_scope_key_uidx" ON "fleet_drift_policies" ("scope_key")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_policies_org_env_uidx" ON "fleet_drift_policies" ("organization_id", "environment")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_drift_reports_org_env_created_idx" ON "fleet_drift_reports" ("organization_id", "environment", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_actions_report_service_uidx" ON "fleet_drift_actions" ("report_id", "service_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_drift_actions_org_service_idx" ON "fleet_drift_actions" ("organization_id", "service_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_policies_scope_key_check" CHECK ("scope_key" = "organization_id" || '|' || "environment")`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_policies_mode_check" CHECK ("mode" IN ('alert', 'reconcile', 'ignore'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_policies_cooldown_check" CHECK ("cooldown_seconds" >= 0 AND "cooldown_seconds" <= 86400)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_reports_status_check" CHECK ("status" IN ('clean', 'drifted', 'reconciled', 'partial', 'refused', 'ignored'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_reports_trigger_check" CHECK ("trigger" IN ('manual', 'scheduled'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_actions_outcome_check" CHECK ("outcome" IN ('triggered', 'refused', 'alerted', 'ignored', 'skipped_paused', 'skipped_cooldown'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_drift_actions_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "fleet_drift_reports"("id") ON DELETE CASCADE`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(tables.map((table) => getTableConfig(table).name)).toEqual([
            'fleet_drift_policies',
            'fleet_drift_reports',
            'fleet_drift_actions',
        ])
        expect(columnNamesOf(fleetDriftPolicies)).toEqual([
            'id',
            'organization_id',
            'environment',
            'environment_id',
            'scope_key',
            'mode',
            'cooldown_seconds',
            'paused_until',
            'pause_lease_owner',
            'pause_reason',
            'cooldown_until',
            'row_version',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetDriftReports)).toEqual([
            'id',
            'organization_id',
            'environment',
            'environment_id',
            'project_id',
            'scope_key',
            'mode',
            'trigger',
            'status',
            'total_services',
            'drifted_count',
            'clean_count',
            'reconciled_count',
            'refused_count',
            'report',
            'refusal_code',
            'refusal_dependency',
            'refusal_manual_path',
            'refusal_reason',
            'created_by',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetDriftActions)).toEqual([
            'id',
            'organization_id',
            'report_id',
            'environment',
            'service_id',
            'project_id',
            'expected_deployment_id',
            'expected_image_ref',
            'actual_deployment_id',
            'actual_image_ref',
            'drift_type',
            'severity',
            'outcome',
            'triggered_deployment_id',
            'refusal_code',
            'refusal_dependency',
            'refusal_manual_path',
            'refusal_reason',
            'detail',
            'created_by',
            'created_at',
        ])
        expect(indexesOf(fleetDriftPolicies)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_drift_policies_scope_key_uidx',
                    unique: true,
                    columns: ['scope_key'],
                },
                {
                    name: 'fleet_drift_policies_org_env_uidx',
                    unique: true,
                    columns: ['organization_id', 'environment'],
                },
                {
                    name: 'fleet_drift_policies_org_updated_idx',
                    unique: false,
                    columns: ['organization_id', 'updated_at'],
                },
            ])
        )
        expect(indexesOf(fleetDriftReports)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_drift_reports_org_env_created_idx',
                    unique: false,
                    columns: ['organization_id', 'environment', 'created_at'],
                },
                {
                    name: 'fleet_drift_reports_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_drift_reports_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(indexesOf(fleetDriftActions)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_drift_actions_report_service_uidx',
                    unique: true,
                    columns: ['report_id', 'service_id'],
                },
                {
                    name: 'fleet_drift_actions_report_created_idx',
                    unique: false,
                    columns: ['report_id', 'created_at'],
                },
                {
                    name: 'fleet_drift_actions_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_drift_actions_org_service_idx',
                    unique: false,
                    columns: ['organization_id', 'service_id', 'created_at'],
                },
            ])
        )
        expect(checksOf(fleetDriftPolicies)).toEqual(
            expect.arrayContaining([
                'fleet_drift_policies_scope_key_check',
                'fleet_drift_policies_mode_check',
                'fleet_drift_policies_cooldown_check',
                'fleet_drift_policies_row_version_check',
                'fleet_drift_policies_environment_check',
                'fleet_drift_policies_actor_check',
                'fleet_drift_policies_pause_check',
            ])
        )
        expect(checksOf(fleetDriftReports)).toEqual(
            expect.arrayContaining([
                'fleet_drift_reports_scope_key_check',
                'fleet_drift_reports_mode_check',
                'fleet_drift_reports_trigger_check',
                'fleet_drift_reports_status_check',
                'fleet_drift_reports_counts_check',
                'fleet_drift_reports_report_check',
                'fleet_drift_reports_environment_check',
                'fleet_drift_reports_actor_check',
                'fleet_drift_reports_refusal_check',
            ])
        )
        expect(checksOf(fleetDriftActions)).toEqual(
            expect.arrayContaining([
                'fleet_drift_actions_drift_type_check',
                'fleet_drift_actions_severity_check',
                'fleet_drift_actions_outcome_check',
                'fleet_drift_actions_detail_check',
                'fleet_drift_actions_refusal_check',
                'fleet_drift_actions_actor_check',
            ])
        )
    })

    it('stores no credential or token columns', () => {
        const denied =
            /password|passwd|secret|private_key|credential|api_key|access_token|refresh_token/i
        for (const table of tables) {
            for (const column of columnNamesOf(table)) {
                expect(column).not.toMatch(denied)
            }
        }
        expect(raw).not.toMatch(
            /"(password|secret|private_key|credential|api_key|access_token|refresh_token)"/i
        )
    })
})
