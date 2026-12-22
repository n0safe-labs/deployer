import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeAppMetricEmitRequests,
    runtimeAppScrapeConfigs,
} from './runtime-app-h05-metrics'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const FOLDER = '20261216013900_0338_runtime_app_metrics'

function migrationSql(folder: string): string {
    const migration = migrations.find((candidate) => candidate.name === folder)
    if (migration === undefined) {
        throw new Error(`migration ${folder} is missing`)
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
    const conditionalTableWrites =
        sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
    expect(tableWrites.length).toBeGreaterThan(0)
    expect(conditionalTableWrites).toHaveLength(tableWrites.length)

    const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
    const conditionalIndexWrites =
        sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
    expect(indexWrites.length).toBeGreaterThan(0)
    expect(conditionalIndexWrites).toHaveLength(indexWrites.length)

    expect(sql).toContain('CREATE OR REPLACE FUNCTION')
    expect(sql).toContain('DROP TRIGGER IF EXISTS')
    expect(sql).toContain('--> statement-breakpoint')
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
    const sqlIndexNames = parsedIndexes
        .filter((index) => index.table === expectedTableName)
        .map((index) => index.name)
        .sort()
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        sqlIndexNames
    )
}

describe('0338 runtime app metrics migration', () => {
    const sql = migrationSql(FOLDER)
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)

    it('sits between 0337 and 0343 and is idempotent', () => {
        const names = migrations.map((migration) => migration.name)
        const position = names.indexOf(FOLDER)
        expect(position).toBeGreaterThan(0)
        expect(names[position - 1]).toBe(
            '20261216013800_0337_runtime_app_sidecars_public_ports'
        )
        expect(position).toBeLessThan(
            names.indexOf('20261216014400_0343_api_key_ip_allowlist')
        )
        expect(
            names.indexOf(
                '20261216013800_0337_runtime_app_sidecars_public_ports'
            )
        ).toBeLessThan(position)
        expectIdempotent(sql)
    })

    it('creates both tables with bounded checks and matches Drizzle', () => {
        const parsedTables = new Map<string, ParsedTable>([
            [
                'runtime_app_metric_emit_requests',
                parseTable(sql, 'runtime_app_metric_emit_requests'),
            ],
            [
                'runtime_app_scrape_configs',
                parseTable(sql, 'runtime_app_scrape_configs'),
            ],
        ])
        expect(
            parsedTables.get('runtime_app_metric_emit_requests')?.columns
        ).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'idempotency_key',
                'fingerprint',
                'request_hash',
                'response',
                'point_count',
                'created_at',
                'expires_at',
            ].sort()
        )
        expect(parsedTables.get('runtime_app_scrape_configs')?.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'enabled',
                'path',
                'port',
                'scheme',
                'interval_seconds',
                'timeout_ms',
                'labels',
                'auth_secret_ref',
                'version',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(
            parsedIndexes
                .filter(
                    (index) =>
                        index.table === 'runtime_app_metric_emit_requests'
                )
                .map((index) => `${index.name}:${String(index.unique)}`)
                .sort()
        ).toEqual(
            [
                'runtime_app_metric_emit_requests_idempotency_uidx:true',
                'runtime_app_metric_emit_requests_fingerprint_idx:false',
                'runtime_app_metric_emit_requests_scope_created_idx:false',
            ].sort()
        )
        expect(
            parsedIndexes
                .filter((index) => index.table === 'runtime_app_scrape_configs')
                .map((index) => `${index.name}:${String(index.unique)}`)
                .sort()
        ).toEqual(
            [
                'runtime_app_scrape_configs_scope_uidx:true',
                'runtime_app_scrape_configs_scope_updated_idx:false',
            ].sort()
        )
        expect(flattened).toContain('WHERE "idempotency_key" IS NOT NULL')
        expect(flattened).toContain(
            'CHECK (left("path", 1) = \'/\' AND char_length("path") BETWEEN 1 AND 512 AND position(\'..\' in "path") = 0 AND position(\'?\' in "path") = 0 AND position(\'#\' in "path") = 0)'
        )
        expect(flattened).toContain('CHECK ("port" BETWEEN 1 AND 65535)')
        expect(flattened).toContain(
            'CHECK ("interval_seconds" BETWEEN 1 AND 3600)'
        )
        expect(flattened).toContain(
            'CHECK ("timeout_ms" BETWEEN 100 AND 60000)'
        )
        expect(flattened).toContain("CHECK (\"scheme\" IN ('http', 'https'))")
        expectDrizzleMatchesSql(
            runtimeAppMetricEmitRequests,
            'runtime_app_metric_emit_requests',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppScrapeConfigs,
            'runtime_app_scrape_configs',
            parsedTables,
            parsedIndexes
        )
    })

    it('installs the LISTEN/NOTIFY trigger on service_metric_samples', () => {
        expect(flattened).toContain(
            "PERFORM pg_notify('deployer_service_metric_samples_changes', '')"
        )
        expect(flattened).toContain(
            'DROP TRIGGER IF EXISTS "service_metric_samples_notify_change" ON "service_metric_samples"'
        )
        expect(flattened).toContain(
            'CREATE TRIGGER "service_metric_samples_notify_change" AFTER INSERT ON "service_metric_samples" FOR EACH STATEMENT EXECUTE FUNCTION "notify_service_metric_samples_changes"()'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "service_metric_samples_emit_scope_observed_idx"'
        )
    })

    it('never stores plaintext secret columns', () => {
        const scrapeColumns = parseTable(
            sql,
            'runtime_app_scrape_configs'
        ).columns
        expect(scrapeColumns).toContain('auth_secret_ref')
        for (const column of scrapeColumns) {
            expect(column).not.toMatch(
                /(secret_value|plaintext|password|token_value|secret$|token$)/
            )
        }
        const emitColumns = parseTable(
            sql,
            'runtime_app_metric_emit_requests'
        ).columns
        for (const column of emitColumns) {
            expect(column).not.toMatch(/(secret|password|token)/)
        }
    })
})
