import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeCollectorRuns,
    runtimeCollectorState,
    runtimeMetricHistoryRuns,
    runtimeMetricHistoryState,
} from './runtime-app-h05-collectors'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const FOLDER = '20261216014000_0339_metric_history_collectors'

function migrationSql(suffix: string): string {
    const migration = migrations.find((candidate) =>
        candidate.name.endsWith(suffix)
    )
    if (migration === undefined) {
        throw new Error(`migration ${suffix} is missing`)
    }
    return readFileSync(migration.sqlPath, 'utf8')
}

type ParsedTable = {
    readonly columns: string[]
    readonly checks: string[]
}

function parseTable(sql: string, tableName: string): ParsedTable {
    const match = new RegExp(
        `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
    ).exec(sql)
    if (match === null) {
        throw new Error(`CREATE TABLE for ${tableName} is missing`)
    }
    const body = match[1] ?? ''
    return {
        columns: Array.from(
            body.matchAll(/^\s*"([a-z0-9_]+)"/gm),
            (columnMatch) => columnMatch[1] ?? ''
        ).sort(),
        checks: Array.from(
            body.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g),
            (checkMatch) => checkMatch[1] ?? ''
        ).sort(),
    }
}

function parseIndexes(sql: string) {
    return Array.from(
        sql.matchAll(
            /CREATE (UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"\s+ON "([a-z0-9_]+)"\s*\(([\s\S]*?)\)(?=\s*(?:WHERE|;))/g
        ),
        (match) => ({
            unique: match[1] !== undefined,
            name: match[2] ?? '',
            table: match[3] ?? '',
        })
    )
}

function expectIdempotent(sql: string): void {
    const tableWrites = sql.match(/CREATE TABLE/g) ?? []
    const tableWritesConditional =
        sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
    expect(tableWrites.length).toBeGreaterThan(0)
    expect(tableWritesConditional).toHaveLength(tableWrites.length)

    const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
    const indexWritesConditional =
        sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
    expect(indexWrites.length).toBeGreaterThan(0)
    expect(indexWritesConditional).toHaveLength(indexWrites.length)
    expect(sql).toContain('--> statement-breakpoint')
}

function expectTableShape(
    sql: string,
    tableName: string,
    expectedColumns: string[],
    expectedChecks: string[],
    expectedIndexes: string[]
): Map<string, ParsedTable> {
    const parsedTables = new Map<string, ParsedTable>([
        [tableName, parseTable(sql, tableName)],
    ])
    expect(parsedTables.get(tableName)?.columns).toEqual(
        [...expectedColumns].sort()
    )
    expect(parsedTables.get(tableName)?.checks).toEqual(
        [...expectedChecks].sort()
    )
    expect(
        parseIndexes(sql)
            .filter((index) => index.table === tableName)
            .map((index) => index.name)
            .sort()
    ).toEqual([...expectedIndexes].sort())
    return parsedTables
}

function expectDrizzleMatchesSql(
    table: Parameters<typeof getTableConfig>[0],
    expectedTableName: string,
    parsedTables: Map<string, ParsedTable>,
    parsedIndexes: ReturnType<typeof parseIndexes>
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
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        parsedIndexes
            .filter((index) => index.table === expectedTableName)
            .map((index) => index.name)
            .sort()
    )
}

describe('0339 metric history and collectors migration', () => {
    const sql = migrationSql('_0339_metric_history_collectors')
    const flattened = flat(sql)

    it('ships in slot 0339 between 0337 and 0343', () => {
        expect(migrations.map((migration) => migration.name)).toContain(FOLDER)
        const slot = (needle: string) =>
            migrations.findIndex((name) => name.name.includes(needle))
        expect(slot('_0337_')).toBeGreaterThan(-1)
        expect(slot('_0339_')).toBeGreaterThan(slot('_0337_'))
        expect(slot('_0339_')).toBeLessThan(slot('_0343_'))
    })

    it('keeps every DDL statement idempotent', () => {
        expectIdempotent(sql)
    })

    it('creates the metric history state and run ledger with exact shapes', () => {
        const metricIndexes = parseIndexes(sql)
        const stateTables = expectTableShape(
            sql,
            'runtime_metric_history_state',
            [
                'id',
                'lease_owner',
                'lease_expires_at',
                'checkpoint',
                'last_started_at',
                'last_finished_at',
                'last_success_at',
                'last_error',
                'updated_at',
            ],
            [
                'runtime_metric_history_state_singleton_check',
                'runtime_metric_history_state_lease_check',
                'runtime_metric_history_state_checkpoint_check',
            ],
            ['runtime_metric_history_state_lease_expires_idx']
        )
        expectDrizzleMatchesSql(
            runtimeMetricHistoryState,
            'runtime_metric_history_state',
            stateTables,
            metricIndexes
        )

        const runTables = expectTableShape(
            sql,
            'runtime_metric_history_runs',
            [
                'id',
                'started_at',
                'finished_at',
                'status',
                'samples',
                'rollups',
                'pruned_raw',
                'pruned_rollups',
                'error',
                'refusal_reason',
                'dependency',
                'lease_owner',
                'created_at',
            ],
            [
                'runtime_metric_history_runs_status_check',
                'runtime_metric_history_runs_counts_check',
                'runtime_metric_history_runs_refused_check',
            ],
            [
                'runtime_metric_history_runs_started_idx',
                'runtime_metric_history_runs_status_started_idx',
            ]
        )
        expectDrizzleMatchesSql(
            runtimeMetricHistoryRuns,
            'runtime_metric_history_runs',
            runTables,
            metricIndexes
        )
        expect(flattened).toContain(
            `CHECK ("status" IN ('succeeded', 'partial', 'failed', 'skipped', 'refused'))`
        )
        expect(flattened).toContain(
            `INSERT INTO "runtime_metric_history_state" ("id") VALUES ('metric-history') ON CONFLICT ("id") DO NOTHING`
        )
    })

    it('creates the collector state and run ledger with exact shapes', () => {
        const collectorIndexes = parseIndexes(sql)
        const stateTables = expectTableShape(
            sql,
            'runtime_collector_state',
            [
                'collector_id',
                'provider',
                'kind',
                'enabled',
                'lease_owner',
                'lease_expires_at',
                'cursor',
                'checkpoint',
                'last_started_at',
                'last_finished_at',
                'last_success_at',
                'last_error',
                'refusal_reason',
                'dependency',
                'manual_path',
                'updated_at',
            ],
            [
                'runtime_collector_state_collector_id_check',
                'runtime_collector_state_provider_check',
                'runtime_collector_state_kind_check',
                'runtime_collector_state_lease_check',
                'runtime_collector_state_cursor_check',
                'runtime_collector_state_checkpoint_check',
            ],
            ['runtime_collector_state_lease_expires_idx']
        )
        expectDrizzleMatchesSql(
            runtimeCollectorState,
            'runtime_collector_state',
            stateTables,
            collectorIndexes
        )

        const runTables = expectTableShape(
            sql,
            'runtime_collector_runs',
            [
                'id',
                'collector_id',
                'provider',
                'kind',
                'started_at',
                'finished_at',
                'status',
                'counts',
                'error',
                'refusal_reason',
                'dependency',
                'manual_path',
                'lease_owner',
                'created_at',
            ],
            [
                'runtime_collector_runs_collector_id_check',
                'runtime_collector_runs_provider_check',
                'runtime_collector_runs_kind_check',
                'runtime_collector_runs_status_check',
                'runtime_collector_runs_counts_check',
                'runtime_collector_runs_refused_check',
            ],
            [
                'runtime_collector_runs_collector_started_idx',
                'runtime_collector_runs_status_started_idx',
            ]
        )
        expectDrizzleMatchesSql(
            runtimeCollectorRuns,
            'runtime_collector_runs',
            runTables,
            collectorIndexes
        )
        expect(flattened).toContain(
            `"collector_id" IN ('kubernetes-logs', 'kubernetes-metrics', 'nomad-logs', 'nomad-metrics')`
        )
        expect(flattened).toContain('jsonb_typeof("counts") = \'object\'')
    })
})
