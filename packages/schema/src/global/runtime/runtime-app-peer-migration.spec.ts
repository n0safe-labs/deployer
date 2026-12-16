import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeAppPeerAudiences,
    runtimeAppPeerGrants,
    runtimeAppPeerKeys,
    runtimeAppPeerRevocations,
} from './runtime-app-peer'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const FOLDER = '20261216005000_0289_runtime_app_peer_auth'
const sql = readFileSync(
    `${GLOBAL_MIGRATIONS_DIR}/${FOLDER}/migration.sql`,
    'utf8'
)
const flattened = flat(sql)

function parseTables(sqlText: string, tableNames: readonly string[]) {
    const tables = new Map<string, { columns: string[]; checks: string[] }>()
    for (const tableName of tableNames) {
        const match = new RegExp(
            `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
        ).exec(sqlText)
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

function parseIndexes(sqlText: string) {
    return Array.from(
        sqlText.matchAll(
            /CREATE (UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"\s+ON "([a-z0-9_]+)"\s*\(([\s\S]*?)\)(?=\s*(?:WHERE|;))/g
        ),
        (match) => ({
            unique: match[1] !== undefined,
            name: match[2] ?? '',
            table: match[3] ?? '',
        })
    )
}

const TABLE_NAMES = [
    'runtime_app_peer_grants',
    'runtime_app_peer_keys',
    'runtime_app_peer_revocations',
    'runtime_app_peer_audiences',
] as const
const parsedTables = parseTables(sql, TABLE_NAMES)
const parsedIndexes = parseIndexes(sql)

function expectDrizzleMatchesSql(
    table: Parameters<typeof getTableConfig>[0],
    tableName: string
) {
    const sqlTable = parsedTables.get(tableName)
    if (sqlTable === undefined) throw new Error(`${tableName} not parsed`)
    const config = getTableConfig(table)
    expect(getTableName(table)).toBe(tableName)
    expect(config.columns.map((column) => column.name).sort()).toEqual(
        sqlTable.columns
    )
    expect(config.checks.map((constraint) => constraint.name).sort()).toEqual(
        sqlTable.checks
    )
    expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
        parsedIndexes
            .filter((index) => index.table === tableName)
            .map((index) => index.name)
            .sort()
    )
}

describe('0289 runtime app peer auth migration', () => {
    it('is present in the global migration order', () => {
        expect(migrations.map((migration) => migration.name)).toContain(FOLDER)
    })

    it('is idempotent and uses no secret columns', () => {
        const tableWrites = sql.match(/CREATE TABLE/g) ?? []
        const conditionalTables = sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
        expect(tableWrites.length).toBe(4)
        expect(conditionalTables).toHaveLength(tableWrites.length)
        const indexWrites = sql.match(/CREATE (?:UNIQUE )?INDEX/g) ?? []
        const conditionalIndexes =
            sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g) ?? []
        expect(indexWrites.length).toBeGreaterThan(0)
        expect(conditionalIndexes).toHaveLength(indexWrites.length)
        expect(sql).toContain('--> statement-breakpoint')
        for (const table of parsedTables.values()) {
            for (const forbidden of [
                'secret',
                'secret_key',
                'signing_key',
                'password',
                'value',
            ]) {
                expect(table.columns).not.toContain(forbidden)
            }
        }
    })

    it('creates grants with active-pair partial unique and checks', () => {
        expectDrizzleMatchesSql(runtimeAppPeerGrants, 'runtime_app_peer_grants')
        expect(flattened).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_grants_active_pair_uidx"`
        )
        expect(flattened).toContain(`WHERE "status" = 'active'`)
        expect(flattened).toContain(
            `CONSTRAINT "runtime_app_peer_grants_source_target_check" CHECK ("source_service_id" <> "target_service_id")`
        )
        expect(flattened).toContain(`DEFAULT '["peer"]'::jsonb`)
    })

    it('creates keys with key hash, algorithm/status/generation checks and unique key id', () => {
        expectDrizzleMatchesSql(runtimeAppPeerKeys, 'runtime_app_peer_keys')
        expect(flattened).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_keys_key_id_uidx" ON "runtime_app_peer_keys" ("key_id")`
        )
        expect(flattened).toContain(
            `CHECK ("status" IN ('active', 'retired', 'revoked'))`
        )
        expect(flattened).toContain(`CHECK ("algorithm" IN ('hmac-sha256'))`)
        expect(flattened).toContain(`CHECK ("generation" >= 1)`)
        expect(flattened).toContain(`ON DELETE CASCADE`)
    })

    it('creates revocations with selector check and tenant/jti indexes', () => {
        expectDrizzleMatchesSql(
            runtimeAppPeerRevocations,
            'runtime_app_peer_revocations'
        )
        expect(flattened).toContain(
            `CONSTRAINT "runtime_app_peer_revocations_selector_check"`
        )
        expect(flattened).toContain(`"credential_jti"`)
        expect(flattened).toContain(
            `CREATE INDEX IF NOT EXISTS "runtime_app_peer_revocations_jti_idx"`
        )
    })

    it('creates audience bindings unique per grant and audience with cascade', () => {
        expectDrizzleMatchesSql(
            runtimeAppPeerAudiences,
            'runtime_app_peer_audiences'
        )
        expect(flattened).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_audiences_grant_audience_uidx" ON "runtime_app_peer_audiences" ("grant_id", "audience")`
        )
        expect(flattened).toContain(
            `REFERENCES "runtime_app_peer_grants"("id") ON DELETE CASCADE`
        )
    })
})
