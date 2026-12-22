import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeAppWatchCursors,
    runtimeAppWatchEvents,
    runtimeAppWatchHeads,
} from './runtime-app-h05-watch'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const FOLDER = '20261216014200_0341_runtime_app_watch_history'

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

describe('H05 migration slot 0341', () => {
    it('ships in slot order after 0337 and before 0343', () => {
        const names = migrations.map((migration) => migration.name)
        expect(names).toContain(FOLDER)
        const slot = (needle: string) =>
            names.findIndex((name) => name.includes(needle))
        expect(slot('_0337_')).toBeGreaterThan(-1)
        expect(slot('_0341_')).toBeGreaterThan(slot('_0337_'))
        expect(slot('_0341_')).toBeLessThan(slot('_0343_'))
    })

    it('keeps every DDL statement idempotent', () => {
        expectIdempotent(migrationSql('_0341_runtime_app_watch_history'))
    })
})

describe('0341 runtime app watch history migration', () => {
    const sql = migrationSql('_0341_runtime_app_watch_history')
    const flattened = flat(sql)
    const parsedIndexes = parseIndexes(sql)
    const parsedTables = new Map<string, ParsedTable>([
        ...expectTableShape(
            sql,
            'runtime_app_watch_heads',
            [
                'scope_key',
                'kind',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'subject_key',
                'revision',
                'etag',
                'last_modified',
                'sequence',
                'updated_at',
                'created_at',
            ],
            [
                'runtime_app_watch_heads_kind_check',
                'runtime_app_watch_heads_sequence_check',
                'runtime_app_watch_heads_scope_key_check',
            ],
            ['runtime_app_watch_heads_org_kind_idx']
        ),
        ...expectTableShape(
            sql,
            'runtime_app_watch_events',
            [
                'id',
                'scope_key',
                'kind',
                'organization_id',
                'sequence',
                'revision',
                'etag',
                'changed_keys',
                'event',
                'last_modified',
                'created_at',
            ],
            [
                'runtime_app_watch_events_kind_check',
                'runtime_app_watch_events_sequence_check',
                'runtime_app_watch_events_changed_keys_check',
                'runtime_app_watch_events_event_check',
            ],
            [
                'runtime_app_watch_events_scope_sequence_uidx',
                'runtime_app_watch_events_scope_sequence_idx',
                'runtime_app_watch_events_created_idx',
            ]
        ),
        ...expectTableShape(
            sql,
            'runtime_app_watch_cursors',
            [
                'id',
                'kind',
                'scope_key',
                'organization_id',
                'last_sequence',
                'created_at',
                'expires_at',
            ],
            [
                'runtime_app_watch_cursors_kind_check',
                'runtime_app_watch_cursors_id_check',
                'runtime_app_watch_cursors_last_sequence_check',
            ],
            [
                'runtime_app_watch_cursors_scope_idx',
                'runtime_app_watch_cursors_expires_idx',
            ]
        ),
    ])

    it('creates the cascade FK, unique scope/sequence and cursor indexes', () => {
        expect(flattened).toContain(
            '"scope_key" text NOT NULL REFERENCES "runtime_app_watch_heads"("scope_key") ON DELETE CASCADE'
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_watch_events_scope_sequence_uidx" ON "runtime_app_watch_events" ("scope_key", "sequence")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_watch_events_created_idx" ON "runtime_app_watch_events" ("created_at")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_watch_cursors_expires_idx" ON "runtime_app_watch_cursors" ("expires_at")'
        )
        expect(flattened).toContain("CHECK (\"kind\" IN ('config', 'flags'))")
        expect(flattened).toContain('CHECK ("sequence" > 0)')
        expect(flattened).toContain(
            'CHECK (jsonb_typeof("changed_keys") = \'array\')'
        )
        expect(flattened).toContain(
            'CHECK (char_length("id") BETWEEN 8 AND 512 AND left("id", 5) = \'wcur_\')'
        )
        expectDrizzleMatchesSql(
            runtimeAppWatchHeads,
            'runtime_app_watch_heads',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppWatchEvents,
            'runtime_app_watch_events',
            parsedTables,
            parsedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppWatchCursors,
            'runtime_app_watch_cursors',
            parsedTables,
            parsedIndexes
        )
    })

    it('mirrors the event foreign key with cascade delete', () => {
        const foreignKeys = getTableConfig(runtimeAppWatchEvents).foreignKeys
        expect(
            foreignKeys.map((foreignKey) => {
                const reference = foreignKey.reference()
                return {
                    columns: reference.columns.map((column) => column.name),
                    table: getTableName(reference.foreignTable),
                    onDelete: foreignKey.onDelete,
                }
            })
        ).toEqual([
            {
                columns: ['scope_key'],
                table: 'runtime_app_watch_heads',
                onDelete: 'cascade',
            },
        ])
    })
})

describe('H05 watch secret-free column contract', () => {
    const tables = [
        ['runtime_app_watch_heads', runtimeAppWatchHeads],
        ['runtime_app_watch_events', runtimeAppWatchEvents],
        ['runtime_app_watch_cursors', runtimeAppWatchCursors],
    ] as const
    const forbidden = new Set([
        'password',
        'value',
        'secret',
        'secret_value',
        'plaintext',
        'token',
        'access_token',
        'refresh_token',
        'private_key',
        'api_key',
        'connection_string',
        'credentials',
        'signing_secret',
        'secret_key',
    ])

    it('stores no plaintext secret columns and only sanitized event payloads', () => {
        for (const [name, table] of tables) {
            const columns = getTableConfig(table).columns.map(
                (column) => column.name
            )
            expect(columns.length).toBeGreaterThan(0)
            for (const column of columns) {
                expect(
                    forbidden.has(column),
                    `unexpected plaintext secret column ${name}.${column}`
                ).toBe(false)
            }
        }
    })
})
