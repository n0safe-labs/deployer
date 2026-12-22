import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { requestEvents } from './request-events'
import {
    runtimeAccessLogSourceRuns,
    runtimeAccessLogSourceState,
    runtimeAppLogDrainRuns,
    runtimeAppLogDrainState,
} from './runtime-app-h05-access-log'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0340_runtime_app_access_log_sources')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

type ParsedTable = { columns: string[]; checks: string[] }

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

    const addColumns = sql.match(/ADD COLUMN/g) ?? []
    const conditionalAddColumns = sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []
    expect(conditionalAddColumns).toHaveLength(addColumns.length)
    expect(sql).toContain('--> statement-breakpoint')
}

function expectDrizzleMatchesSql(
    table: Parameters<typeof getTableConfig>[0],
    parsed: ParsedTable,
    parsedIndexes: ReturnType<typeof parseIndexes>
): void {
    const config = getTableConfig(table)
    const name = getTableName(table)
    const sqlTable = parsed
    expect(name).toBeTruthy()
    expect(config.columns.map((column) => column.name).sort()).toEqual(
        sqlTable.columns
    )
    expect(config.checks.map((constraint) => constraint.name).sort()).toEqual(
        sqlTable.checks
    )
    const sqlIndexNames = parsedIndexes
        .filter((index) => index.table === name)
        .map((index) => index.name)
        .sort()
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        sqlIndexNames
    )
}

describe('0340 runtime app access-log sources migration', () => {
    it('ships in global order after 0337 with unique slots', () => {
        expect(migration).toBeDefined()
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0340_runtime_app_access_log_sources')).toBeGreaterThan(
            of('_0337_runtime_app_sidecars_public_ports')
        )
        expect(of('_0340_runtime_app_access_log_sources')).toBeLessThan(
            of('_0343_api_key_ip_allowlist')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('is idempotent and never stores secret material', () => {
        expectIdempotent(raw)
        expect(raw).not.toMatch(/token\s+text|password|secret\s+text/i)
        expect(flat).toContain(
            'ALTER TABLE "request_events" ADD COLUMN IF NOT EXISTS "source" text DEFAULT \'traefik\' NOT NULL'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "request_events_source_occurred_idx" ON "request_events" ("source", "occurred_at")'
        )
    })

    it('mirrors request_events.source and its index', () => {
        const config = getTableConfig(requestEvents)
        const source = config.columns.find((column) => column.name === 'source')
        expect(source).toMatchObject({
            notNull: true,
            hasDefault: true,
        })
        expect(config.indexes.map((index) => index.config.name)).toContain(
            'request_events_source_occurred_idx'
        )
    })

    it('creates the four tables with checks and indexes matching Drizzle', () => {
        const tables = [
            [runtimeAppLogDrainState, 'runtime_app_log_drain_state'],
            [runtimeAppLogDrainRuns, 'runtime_app_log_drain_runs'],
            [runtimeAccessLogSourceState, 'runtime_access_log_source_state'],
            [runtimeAccessLogSourceRuns, 'runtime_access_log_source_runs'],
        ] as const
        const parsedIndexes = parseIndexes(raw)
        for (const [table, name] of tables) {
            expect(getTableName(table)).toBe(name)
            const parsed = parseTable(raw, name)
            expectDrizzleMatchesSql(table, parsed, parsedIndexes)
            expect(parsed.columns.length).toBeGreaterThan(0)
        }
        expect(
            parseTable(raw, 'runtime_access_log_source_state').checks
        ).toEqual([
            'runtime_access_log_source_state_cursor_check',
            'runtime_access_log_source_state_lease_check',
            'runtime_access_log_source_state_source_check',
        ])
        expect(
            parseTable(raw, 'runtime_access_log_source_runs').checks
        ).toEqual([
            'runtime_access_log_source_runs_counts_check',
            'runtime_access_log_source_runs_refused_check',
            'runtime_access_log_source_runs_source_check',
            'runtime_access_log_source_runs_status_check',
        ])
        expect(parseTable(raw, 'runtime_app_log_drain_runs').checks).toEqual([
            'runtime_app_log_drain_runs_counts_check',
            'runtime_app_log_drain_runs_refused_check',
            'runtime_app_log_drain_runs_status_check',
        ])
    })
})
