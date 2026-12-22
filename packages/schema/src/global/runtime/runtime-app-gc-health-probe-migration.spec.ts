import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppGcRuns, runtimeAppGcState } from './runtime-app-gc'
import {
    runtimeAppHealthProbeRuns,
    runtimeAppHealthProbeState,
} from './runtime-app-health-probe'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0327_runtime_app_gc_health_probes')
)
if (migration === undefined) {
    throw new Error('migration 0327_runtime_app_gc_health_probes is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

const TABLES = [
    'runtime_app_gc_runs',
    'runtime_app_gc_state',
    'runtime_app_health_probe_runs',
    'runtime_app_health_probe_state',
] as const

type ParsedTable = {
    readonly columns: string[]
    readonly checks: string[]
}

function parseTables(source: string) {
    const tables = new Map<string, ParsedTable>()
    for (const tableName of TABLES) {
        const match = new RegExp(
            `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
        ).exec(source)
        if (match === null) {
            throw new Error(`CREATE TABLE for ${tableName} is missing`)
        }
        const body = match[1] ?? ''
        tables.set(tableName, {
            columns: Array.from(
                body.matchAll(/^\s*"([a-z0-9_]+)"/gm),
                (columnMatch) => columnMatch[1] ?? ''
            ).sort(),
            checks: Array.from(
                body.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
                (checkMatch) => checkMatch[1] ?? ''
            ).sort(),
        })
    }
    return tables
}

function parseIndexes(source: string) {
    return Array.from(
        source.matchAll(
            /CREATE (UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"\s+ON "([a-z0-9_]+)"\s*\(([\s\S]*?)\)(?=\s*(?:WHERE|;))/g
        ),
        (match) => ({
            unique: match[1] !== undefined,
            name: match[2] ?? '',
            table: match[3] ?? '',
        })
    )
}

const parsedTables = parseTables(sql)
const parsedIndexes = parseIndexes(sql)

function expectDrizzleMatchesSql(
    table: Parameters<typeof getTableConfig>[0],
    expectedTableName: string
): void {
    const sqlTable = parsedTables.get(expectedTableName)
    if (sqlTable === undefined) {
        throw new Error(`${expectedTableName} was not parsed from SQL`)
    }
    const config = getTableConfig(table)
    expect(getTableName(table)).toBe(expectedTableName)
    expect(config.columns.map((column) => column.name).sort()).toEqual(
        sqlTable.columns
    )
    expect(config.checks.map((constraint) => constraint.name).sort()).toEqual(
        sqlTable.checks
    )
    const sqlIndexNames = parsedIndexes
        .filter((index) => index.table === expectedTableName)
        .map((index) => index.name)
        .sort()
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        sqlIndexNames
    )
}

describe('0327 runtime-app GC + health probe migration', () => {
    it('creates every table and index idempotently with breakpoints', () => {
        const tableWrites = sql.match(/CREATE TABLE/g) ?? []
        expect(tableWrites).toHaveLength(TABLES.length)
        expect(sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).toHaveLength(
            TABLES.length
        )
        const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
        expect(indexWrites.length).toBeGreaterThan(0)
        expect(
            sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
        ).toHaveLength(indexWrites.length)
        expect(sql).toContain('--> statement-breakpoint')
        for (const table of TABLES) {
            expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
            expect(parsedTables.get(table)?.columns.length).toBeGreaterThan(4)
        }
        expect(flattened).toContain(
            `INSERT INTO "runtime_app_gc_state" ("id") VALUES ('global') ON CONFLICT ("id") DO NOTHING`
        )
    })

    it('defines the GC run ledger columns, checks and indexes', () => {
        const table = parsedTables.get('runtime_app_gc_runs')
        expect(table?.columns).toEqual(
            [
                'id',
                'trigger',
                'status',
                'dry_run',
                'cutoff',
                'processes_expired',
                'orphan_containers_removed',
                'jobs_expired',
                'schedule_runs_reconciled',
                'port_leases_expired',
                'tasks_expired',
                'storage_leases_expired',
                'secret_leases_expired',
                'events_pruned',
                'batches',
                'truncated',
                'refusal_code',
                'dependency',
                'manual_path',
                'error',
                'details',
                'actor_id',
                'started_at',
                'finished_at',
            ].sort()
        )
        expect(table?.checks).toEqual(
            [
                'runtime_app_gc_runs_trigger_check',
                'runtime_app_gc_runs_status_check',
                'runtime_app_gc_runs_counts_check',
                'runtime_app_gc_runs_status_finished_check',
                'runtime_app_gc_runs_refused_check',
                'runtime_app_gc_runs_details_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_gc_runs_status_finished_check" CHECK (("status" = \'running\' AND "finished_at" IS NULL) OR ("status" <> \'running\' AND "finished_at" IS NOT NULL))'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_gc_runs_refused_check" CHECK ("status" <> \'refused\' OR "refusal_code" IS NOT NULL)'
        )
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_gc_runs_started_idx',
                'runtime_app_gc_runs_status_started_idx',
                'runtime_app_gc_state_lease_expires_idx',
                'runtime_app_health_probe_runs_deployment_slot_uidx',
                'runtime_app_health_probe_runs_org_deployment_checked_idx',
                'runtime_app_health_probe_runs_deployment_checked_idx',
                'runtime_app_health_probe_runs_status_checked_idx',
                'runtime_app_health_probe_state_lease_expires_idx',
                'runtime_app_health_probe_state_org_deployment_idx',
            ].sort()
        )
    })

    it('defines the singleton GC state lease checks', () => {
        const table = parsedTables.get('runtime_app_gc_state')
        expect(table?.columns).toEqual(
            [
                'id',
                'lease_owner',
                'lease_expires_at',
                'last_run_at',
                'updated_at',
            ].sort()
        )
        expect(table?.checks).toEqual(
            [
                'runtime_app_gc_state_singleton_check',
                'runtime_app_gc_state_lease_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_gc_state_singleton_check" CHECK ("id" = \'global\')'
        )
    })

    it('defines the health probe history uniqueness and honest report fields', () => {
        const table = parsedTables.get('runtime_app_health_probe_runs')
        expect(table?.checks).toEqual(
            [
                'runtime_app_health_probe_runs_target_kind_check',
                'runtime_app_health_probe_runs_probe_kind_check',
                'runtime_app_health_probe_runs_status_check',
                'runtime_app_health_probe_runs_previous_status_check',
                'runtime_app_health_probe_runs_transition_check',
                'runtime_app_health_probe_runs_duration_check',
                'runtime_app_health_probe_runs_report_status_check',
                'runtime_app_health_probe_runs_notification_status_check',
                'runtime_app_health_probe_runs_details_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_health_probe_runs_report_status_check\" CHECK (\"report_status\" IN ('not_configured', 'reported', 'failed', 'refused'))"
        )
        const slot = parsedIndexes.find(
            (index) =>
                index.name ===
                'runtime_app_health_probe_runs_deployment_slot_uidx'
        )
        expect(slot?.unique).toBe(true)
    })

    it('defines the health state thresholds, counts, revision and lease checks', () => {
        const table = parsedTables.get('runtime_app_health_probe_state')
        expect(table?.checks).toEqual(
            [
                'runtime_app_health_probe_state_target_kind_check',
                'runtime_app_health_probe_state_status_check',
                'runtime_app_health_probe_state_counts_check',
                'runtime_app_health_probe_state_thresholds_check',
                'runtime_app_health_probe_state_lease_check',
                'runtime_app_health_probe_state_revision_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_health_probe_state_thresholds_check" CHECK ("failure_threshold" >= 1 AND "recovery_threshold" >= 1)'
        )
    })

    it('matches the Drizzle schemas', () => {
        expectDrizzleMatchesSql(runtimeAppGcRuns, 'runtime_app_gc_runs')
        expectDrizzleMatchesSql(runtimeAppGcState, 'runtime_app_gc_state')
        expectDrizzleMatchesSql(
            runtimeAppHealthProbeRuns,
            'runtime_app_health_probe_runs'
        )
        expectDrizzleMatchesSql(
            runtimeAppHealthProbeState,
            'runtime_app_health_probe_state'
        )
    })

    it('stores no secret columns', () => {
        const forbidden = new Set([
            'secret_access_key',
            'session_token',
            'password',
            'value',
            'secret_value',
        ])
        for (const table of parsedTables.values()) {
            for (const column of table.columns) {
                expect(forbidden.has(column)).toBe(false)
            }
        }
    })
})
