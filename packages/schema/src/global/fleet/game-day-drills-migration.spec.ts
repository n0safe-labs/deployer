import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    fleetSafeFaultAuditEvents,
    fleetSafeFaultDrills,
    fleetSafeFaultInjections,
    fleetSafeFaultTimeline,
} from './game-day-drills'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0396_safe_fault_game_days')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const tables = [
    fleetSafeFaultDrills,
    fleetSafeFaultInjections,
    fleetSafeFaultTimeline,
    fleetSafeFaultAuditEvents,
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

describe('0396 safe-fault game day drills migration', () => {
    it('ships in global order at slot 0396 with unique migration names', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe('20261216023700_0396_safe_fault_game_days')
        expect(raw).toContain('--> statement-breakpoint')
        expect(raw).toContain('CREATE TABLE IF NOT EXISTS')
        expect(raw).toContain('CREATE INDEX IF NOT EXISTS')
        expect(raw).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0396_safe_fault_game_days')).toBeGreaterThan(
            of('_0384_audit_org_attribution')
        )
        expect(of('_0396_safe_fault_game_days')).toBeLessThan(
            of('_0400_dr_replication')
        )
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('creates drills, injections, timeline and audit tables with constraints', () => {
        for (const table of [
            'fleet_safe_fault_drills',
            'fleet_safe_fault_injections',
            'fleet_safe_fault_timeline',
            'fleet_safe_fault_audit_events',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
        }
        expect(flat).toContain(
            `"fault_plan" jsonb DEFAULT '[]'::jsonb NOT NULL`
        )
        expect(flat).toContain(
            `"preconditions" jsonb DEFAULT '{}'::jsonb NOT NULL`
        )
        expect(flat).toContain(`"row_version" integer DEFAULT 1 NOT NULL`)
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_safe_fault_drills_org_created_idx" ON "fleet_safe_fault_drills" ("organization_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_safe_fault_drills_org_status_idx" ON "fleet_safe_fault_drills" ("organization_id", "status")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_safe_fault_injections_drill_sequence_uidx" ON "fleet_safe_fault_injections" ("drill_id", "sequence")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "fleet_safe_fault_timeline_drill_sequence_uidx" ON "fleet_safe_fault_timeline" ("drill_id", "sequence")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "fleet_safe_fault_audit_events_org_created_idx" ON "fleet_safe_fault_audit_events" ("organization_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_status_check" CHECK ("status" IN ('planned', 'running', 'observing', 'reverting', 'completed', 'aborted', 'failed', 'revert_failed', 'blocked'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_scenario_check" CHECK (char_length("scenario") >= 1 AND char_length("scenario") <= 500)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_blast_cap_check" CHECK ("blast_cap" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_observation_ms_check" CHECK ("observation_ms" >= 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_max_backup_age_ms_check" CHECK ("max_backup_age_ms" >= 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_drills_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_injections_fault_kind_check" CHECK ("fault_kind" IN ('stop_replica', 'kill_pg_task', 'drop_wireguard', 'block_api_door'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_injections_status_check" CHECK ("status" IN ('planned', 'injected', 'reverted', 'revert_failed', 'failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_timeline_kind_check" CHECK (char_length("kind") >= 1 AND char_length("kind") <= 120)`
        )
        expect(flat).toContain(
            `CONSTRAINT "fleet_safe_fault_audit_events_detail_check" CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096)`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("drill_id") REFERENCES "fleet_safe_fault_drills"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("drill_id") REFERENCES "fleet_safe_fault_drills"("id") ON DELETE SET NULL`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(tables.map((table) => getTableConfig(table).name)).toEqual([
            'fleet_safe_fault_drills',
            'fleet_safe_fault_injections',
            'fleet_safe_fault_timeline',
            'fleet_safe_fault_audit_events',
        ])
        expect(columnNamesOf(fleetSafeFaultDrills)).toEqual([
            'id',
            'organization_id',
            'scenario',
            'status',
            'blast_cap',
            'observation_ms',
            'max_backup_age_ms',
            'fault_plan',
            'preconditions',
            'abort_requested_at',
            'started_at',
            'finished_at',
            'metrics',
            'rto_report',
            'refusal_code',
            'refusal_dependency',
            'refusal_manual_path',
            'refusal_reason',
            'failure_code',
            'failure_reason',
            'row_version',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(fleetSafeFaultInjections)).toEqual([
            'id',
            'drill_id',
            'sequence',
            'fault_kind',
            'target',
            'status',
            'injected_at',
            'reverted_at',
            'detail',
        ])
        expect(columnNamesOf(fleetSafeFaultTimeline)).toEqual([
            'id',
            'drill_id',
            'sequence',
            'at',
            'kind',
            'fault_id',
            'detail',
        ])
        expect(columnNamesOf(fleetSafeFaultAuditEvents)).toEqual([
            'id',
            'organization_id',
            'drill_id',
            'actor_id',
            'action',
            'detail',
            'created_at',
        ])
        expect(indexesOf(fleetSafeFaultDrills)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_safe_fault_drills_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_safe_fault_drills_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(indexesOf(fleetSafeFaultInjections)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_safe_fault_injections_drill_sequence_uidx',
                    unique: true,
                    columns: ['drill_id', 'sequence'],
                },
            ])
        )
        expect(indexesOf(fleetSafeFaultTimeline)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_safe_fault_timeline_drill_sequence_uidx',
                    unique: true,
                    columns: ['drill_id', 'sequence'],
                },
            ])
        )
        expect(indexesOf(fleetSafeFaultAuditEvents)).toEqual(
            expect.arrayContaining([
                {
                    name: 'fleet_safe_fault_audit_events_org_created_idx',
                    unique: false,
                    columns: ['organization_id', 'created_at'],
                },
                {
                    name: 'fleet_safe_fault_audit_events_drill_created_idx',
                    unique: false,
                    columns: ['drill_id', 'created_at'],
                },
            ])
        )
        expect(checksOf(fleetSafeFaultDrills)).toEqual(
            expect.arrayContaining([
                'fleet_safe_fault_drills_status_check',
                'fleet_safe_fault_drills_scenario_check',
                'fleet_safe_fault_drills_blast_cap_check',
                'fleet_safe_fault_drills_observation_ms_check',
                'fleet_safe_fault_drills_max_backup_age_ms_check',
                'fleet_safe_fault_drills_fault_plan_check',
                'fleet_safe_fault_drills_preconditions_check',
                'fleet_safe_fault_drills_row_version_check',
            ])
        )
        expect(checksOf(fleetSafeFaultInjections)).toEqual(
            expect.arrayContaining([
                'fleet_safe_fault_injections_fault_kind_check',
                'fleet_safe_fault_injections_status_check',
                'fleet_safe_fault_injections_sequence_check',
                'fleet_safe_fault_injections_target_check',
            ])
        )
        expect(checksOf(fleetSafeFaultTimeline)).toEqual(
            expect.arrayContaining([
                'fleet_safe_fault_timeline_sequence_check',
                'fleet_safe_fault_timeline_kind_check',
                'fleet_safe_fault_timeline_detail_check',
            ])
        )
        expect(checksOf(fleetSafeFaultAuditEvents)).toEqual(
            expect.arrayContaining([
                'fleet_safe_fault_audit_events_actor_check',
                'fleet_safe_fault_audit_events_action_check',
                'fleet_safe_fault_audit_events_detail_check',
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
