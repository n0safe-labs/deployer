import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    fleetFailoverAuditEvents,
    fleetFailoverExecutionSteps,
    fleetFailoverExecutions,
    fleetFailoverIdempotencyKeys,
    fleetGameDayDrills,
} from './failover-execution'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0358_fleet_failover_execution')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const tables = [
    fleetFailoverExecutions,
    fleetFailoverExecutionSteps,
    fleetGameDayDrills,
    fleetFailoverIdempotencyKeys,
    fleetFailoverAuditEvents,
] as const

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))
const columnNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    columnsOf(table).map((column) => column.name)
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

describe('0358 fleet failover execution migration', () => {
    it('ships in global order at slot 0358 with unique migration names', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe(
            '20261216015900_0358_fleet_failover_execution'
        )
        expect(raw).toContain('--> statement-breakpoint')
        expect(raw).toContain('CREATE TABLE IF NOT EXISTS')
        expect(raw).toContain('CREATE INDEX IF NOT EXISTS')
        expect(raw).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0358_fleet_failover_execution')).toBeGreaterThan(
            of('_0357_runtime_log_retention')
        )
        expect(of('_0358_fleet_failover_execution')).toBeLessThan(
            of('_0363_audit_siem_sinks')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates executions, steps, drills, idempotency and audit tables with constraints', () => {
        for (const table of [
            'fleet_failover_executions',
            'fleet_failover_execution_steps',
            'fleet_game_day_drills',
            'fleet_failover_idempotency_keys',
            'fleet_failover_audit_events',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
        }
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_executions_active_scope_uidx" ON "fleet_failover_executions" ("scope_key") WHERE "status" IN ('pending', 'running')`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_execution_steps_execution_step_uidx" ON "fleet_failover_execution_steps" ("execution_id", "step_key")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_game_day_drills_org_idempotency_uidx" ON "fleet_game_day_drills" ("organization_id", "idempotency_key")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_idempotency_keys_org_operation_key_uidx" ON "fleet_failover_idempotency_keys" ("organization_id", "operation", "idempotency_key")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_failover_executions_org_created_idx" ON "fleet_failover_executions" ("organization_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_failover_execution_steps_execution_seq_idx" ON "fleet_failover_execution_steps" ("execution_id", "sequence")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_failover_audit_events_org_created_idx" ON "fleet_failover_audit_events" ("organization_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_executions_scope_key_check" CHECK ("scope_key" = "organization_id" || '|' || COALESCE("environment_id"::text, ''))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_executions_status_check" CHECK ("status" IN ('pending', 'running', 'succeeded', 'partial', 'failed', 'rolled_back', 'rollback_failed', 'refused'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_executions_simulation_check" CHECK (("mode" = 'drill' AND "simulation" = true) OR ("mode" = 'live' AND "simulation" = false))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_execution_steps_kind_check" CHECK ("kind" IN ('preflight', 'execution', 'compensation'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_execution_steps_status_check" CHECK ("status" IN ('pending', 'running', 'passed', 'failed', 'blocked', 'simulated', 'succeeded', 'skipped', 'compensated', 'compensation_failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_game_day_drills_simulation_check" CHECK ("simulation" = true)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_game_day_drills_status_check" CHECK ("status" IN ('planned', 'running', 'completed', 'blocked', 'failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_game_day_drills_checklist_check" CHECK (jsonb_typeof("checklist") = 'array')`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_idempotency_keys_operation_check" CHECK ("operation" IN ('create', 'start', 'resume', 'rollback', 'drill_create', 'drill_run'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_idempotency_keys_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_failover_audit_events_detail_check" CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096)`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE SET NULL`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("drill_id") REFERENCES "fleet_game_day_drills"("id") ON DELETE SET NULL`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(tables.map((table) => getTableConfig(table).name)).toEqual([
            'fleet_failover_executions',
            'fleet_failover_execution_steps',
            'fleet_game_day_drills',
            'fleet_failover_idempotency_keys',
            'fleet_failover_audit_events',
        ])
        expect(columnNamesOf(fleetFailoverExecutions)).toEqual([
            'id',
            'organization_id',
            'scope_key',
            'environment_id',
            'project_id',
            'from_region',
            'to_region',
            'mode',
            'status',
            'simulation',
            'idempotency_key',
            'plan',
            'preflight',
            'preflight_status',
            'refusal_code',
            'refusal_dependency',
            'refusal_manual_path',
            'refusal_reason',
            'checkpoint',
            'row_version',
            'created_by',
            'updated_by',
            'started_at',
            'finished_at',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetFailoverExecutionSteps)).toEqual([
            'id',
            'execution_id',
            'step_key',
            'kind',
            'sequence',
            'status',
            'dependency',
            'idempotency_key',
            'attempts',
            'simulation',
            'detail',
            'output',
            'refusal_code',
            'refusal_dependency',
            'refusal_manual_path',
            'refusal_reason',
            'started_at',
            'finished_at',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetGameDayDrills)).toEqual([
            'id',
            'organization_id',
            'environment_id',
            'project_id',
            'scenario',
            'simulation',
            'from_region',
            'to_region',
            'status',
            'checklist',
            'notes',
            'results',
            'idempotency_key',
            'created_by',
            'execution_id',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetFailoverIdempotencyKeys)).toEqual([
            'id',
            'organization_id',
            'operation',
            'idempotency_key',
            'request_hash',
            'execution_id',
            'drill_id',
            'created_at',
        ])
        expect(columnNamesOf(fleetFailoverAuditEvents)).toEqual([
            'id',
            'organization_id',
            'execution_id',
            'drill_id',
            'actor_id',
            'action',
            'detail',
            'created_at',
        ])
        expect(indexesOf(fleetFailoverExecutions)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_failover_executions_active_scope_uidx',
                    unique: true,
                    columns: ['scope_key'],
                },
                {
                    name: 'fleet_failover_executions_org_idempotency_uidx',
                    unique: true,
                    columns: ['organization_id', 'idempotency_key'],
                },
                {
                    name: 'fleet_failover_executions_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_failover_executions_org_env_status_idx',
                    unique: false,
                    columns: ['organization_id', 'environment_id', 'status'],
                },
            ])
        )
        expect(indexesOf(fleetFailoverExecutionSteps)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_failover_execution_steps_execution_step_uidx',
                    unique: true,
                    columns: ['execution_id', 'step_key'],
                },
                {
                    name: 'fleet_failover_execution_steps_execution_seq_idx',
                    unique: false,
                    columns: ['execution_id', 'sequence'],
                },
            ])
        )
        expect(indexesOf(fleetGameDayDrills)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_game_day_drills_org_idempotency_uidx',
                    unique: true,
                    columns: ['organization_id', 'idempotency_key'],
                },
                {
                    name: 'fleet_game_day_drills_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
            ])
        )
        expect(indexesOf(fleetFailoverIdempotencyKeys)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_failover_idempotency_keys_org_operation_key_uidx',
                    unique: true,
                    columns: [
                        'organization_id',
                        'operation',
                        'idempotency_key',
                    ],
                },
                {
                    name: 'fleet_failover_idempotency_keys_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
            ])
        )
        expect(indexesOf(fleetFailoverAuditEvents)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_failover_audit_events_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_failover_audit_events_execution_created_idx',
                    unique: false,
                    columns: ['execution_id', 'created_at'],
                },
            ])
        )
        expect(checksOf(fleetFailoverExecutions)).toEqual(
            expect.arrayContaining([
                'fleet_failover_executions_scope_key_check',
                'fleet_failover_executions_mode_check',
                'fleet_failover_executions_status_check',
                'fleet_failover_executions_preflight_status_check',
                'fleet_failover_executions_simulation_check',
                'fleet_failover_executions_regions_check',
                'fleet_failover_executions_row_version_check',
                'fleet_failover_executions_idempotency_key_check',
            ])
        )
        expect(checksOf(fleetFailoverExecutionSteps)).toEqual(
            expect.arrayContaining([
                'fleet_failover_execution_steps_kind_check',
                'fleet_failover_execution_steps_status_check',
                'fleet_failover_execution_steps_sequence_check',
                'fleet_failover_execution_steps_attempts_check',
                'fleet_failover_execution_steps_idempotency_key_check',
                'fleet_failover_execution_steps_detail_check',
            ])
        )
        expect(checksOf(fleetGameDayDrills)).toEqual(
            expect.arrayContaining([
                'fleet_game_day_drills_simulation_check',
                'fleet_game_day_drills_status_check',
                'fleet_game_day_drills_regions_check',
                'fleet_game_day_drills_scenario_check',
                'fleet_game_day_drills_notes_check',
                'fleet_game_day_drills_checklist_check',
                'fleet_game_day_drills_results_check',
                'fleet_game_day_drills_idempotency_key_check',
            ])
        )
        expect(checksOf(fleetFailoverIdempotencyKeys)).toEqual(
            expect.arrayContaining([
                'fleet_failover_idempotency_keys_operation_check',
                'fleet_failover_idempotency_keys_key_check',
                'fleet_failover_idempotency_keys_request_hash_check',
            ])
        )
        expect(checksOf(fleetFailoverAuditEvents)).toEqual(
            expect.arrayContaining([
                'fleet_failover_audit_events_actor_check',
                'fleet_failover_audit_events_action_check',
                'fleet_failover_audit_events_detail_check',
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
