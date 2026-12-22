import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppAuditEvents } from './runtime-app-audit'
import {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
} from './runtime-app-secrets'
import { runtimeAppStorageCredentialLeases } from './runtime-app-storage-lease'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)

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

function parseTables(sql: string, tableNames: readonly string[]) {
    const tables = new Map<string, ParsedTable>()
    for (const tableName of tableNames) {
        const match = new RegExp(
            `CREATE TABLE IF NOT EXISTS "${tableName}" \\(([\\s\\S]*?)\\n\\);`
        ).exec(sql)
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

function expectNoSecretColumns(tables: Iterable<ParsedTable>): void {
    const forbidden = new Set([
        'secret_access_key',
        'session_token',
        'password',
        'value',
    ])
    for (const table of tables) {
        for (const column of table.columns) {
            expect(
                forbidden.has(column),
                `unexpected secret column ${column}`
            ).toBe(false)
        }
    }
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

const AUDIT_FOLDER = '20261216003900_0278_runtime_app_audit_events'
const STORAGE_LEASE_FOLDER =
    '20261216004000_0279_runtime_app_storage_credential_leases'
const SECRET_GRANTS_FOLDER = '20261216004300_0282_runtime_app_secret_grants'

describe('G03 runtime-app service migrations', () => {
    it('contains the exact 0278/0279/0282 folders and leaves 0280/0281 intentionally unused', () => {
        const names = migrations.map((migration) => migration.name)
        expect(names).toContain(AUDIT_FOLDER)
        expect(names).toContain(STORAGE_LEASE_FOLDER)
        expect(names).toContain(SECRET_GRANTS_FOLDER)
        // Slots 0280 and 0281 are intentionally UNUSED: no migration folder is
        // created for them so the G03 sequence skips those numbers on purpose.
        expect(names.some((name) => name.includes('_0280_'))).toBe(false)
        expect(names.some((name) => name.includes('_0281_'))).toBe(false)
    })
})

describe('0278 runtime app audit events migration', () => {
    const sql = migrationSql('_0278_runtime_app_audit_events')
    const flattened = flat(sql)
    const tableName = 'runtime_app_audit_events'
    const parsedTables = parseTables(sql, [tableName])
    const parsedIndexes = parseIndexes(sql)
    const table = parsedTables.get(tableName)
    if (table === undefined) {
        throw new Error('runtime_app_audit_events table missing')
    }

    it('creates the table idempotently with exact columns and outcome check', () => {
        expectIdempotent(sql)
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_audit_events"'
        )
        expect(table.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'action',
                'resource_type',
                'resource_id',
                'outcome',
                'reason',
                'request_id',
                'traceparent',
                'lease_id',
                'metadata',
                'created_at',
            ].sort()
        )
        expect(flattened).toContain('"id" bigserial PRIMARY KEY')
        expect(flattened).toContain('"metadata" jsonb,')
        expect(flattened).toContain(
            '"created_at" timestamp with time zone DEFAULT now() NOT NULL'
        )
        expect(table.checks).toEqual(['runtime_app_audit_events_outcome_check'])
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_audit_events_outcome_check\" CHECK (\"outcome\" IN ('allowed', 'denied', 'failed'))"
        )
        expectNoSecretColumns([table])
    })

    it('creates the read indexes idempotently', () => {
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_audit_events_org_created_idx',
                'runtime_app_audit_events_service_created_idx',
                'runtime_app_audit_events_action_created_idx',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_org_created_idx" ON "runtime_app_audit_events" ("organization_id", "created_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_service_created_idx" ON "runtime_app_audit_events" ("service_id", "created_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_action_created_idx" ON "runtime_app_audit_events" ("action", "created_at" DESC)'
        )
    })

    it('matches the Drizzle schema', () => {
        expectDrizzleMatchesSql(
            runtimeAppAuditEvents,
            tableName,
            parsedTables,
            parsedIndexes
        )
    })
})

describe('0279 runtime app storage credential leases migration', () => {
    const sql = migrationSql('_0279_runtime_app_storage_credential_leases')
    const flattened = flat(sql)
    const tableName = 'runtime_app_storage_credential_leases'
    const parsedTables = parseTables(sql, [tableName])
    const parsedIndexes = parseIndexes(sql)
    const table = parsedTables.get(tableName)
    if (table === undefined) {
        throw new Error('runtime_app_storage_credential_leases table missing')
    }

    it('creates the table idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_storage_credential_leases"'
        )
        expect(table.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'bucket_id',
                'bucket_name',
                'prefix',
                'access_key_id',
                'status',
                'issued_at',
                'expires_at',
                'revoked_at',
                'last_error',
                'created_at',
            ].sort()
        )
        expect(table.checks).toEqual(
            [
                'runtime_app_storage_credential_leases_status_check',
                'runtime_app_storage_credential_leases_bucket_name_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_storage_credential_leases_status_check\" CHECK (\"status\" IN ('active', 'expired', 'revoked', 'failed'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_storage_credential_leases_bucket_name_check" CHECK (char_length("bucket_name") > 0)'
        )
        expectNoSecretColumns([table])
    })

    it('creates the partial active unique index and lookup indexes idempotently', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_active_uidx" ON "runtime_app_storage_credential_leases" ("organization_id", "service_id", "deployment_id", "bucket_id") WHERE "status" = \'active\''
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_workload_bucket_idx" ON "runtime_app_storage_credential_leases" ("organization_id", "service_id", "deployment_id", "bucket_id", "status")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_status_expires_idx" ON "runtime_app_storage_credential_leases" ("status", "expires_at")'
        )
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_storage_credential_leases_active_uidx',
                'runtime_app_storage_credential_leases_workload_bucket_idx',
                'runtime_app_storage_credential_leases_status_expires_idx',
            ].sort()
        )
        const active = parsedIndexes.find(
            (index) =>
                index.name ===
                'runtime_app_storage_credential_leases_active_uidx'
        )
        expect(active?.unique).toBe(true)
    })

    it('matches the Drizzle schema and partial unique index', () => {
        expectDrizzleMatchesSql(
            runtimeAppStorageCredentialLeases,
            tableName,
            parsedTables,
            parsedIndexes
        )
        const active = getTableConfig(
            runtimeAppStorageCredentialLeases
        ).indexes.find(
            (index) =>
                index.config.name ===
                'runtime_app_storage_credential_leases_active_uidx'
        )
        expect(active?.config.unique).toBe(true)
        expect(active?.config.where).toBeDefined()
    })
})

describe('0282 runtime app secret grants migration', () => {
    const sql = migrationSql('_0282_runtime_app_secret_grants')
    const flattened = flat(sql)
    const grantTableName = 'runtime_app_secret_grants'
    const leaseTableName = 'runtime_app_secret_leases'
    const parsedTables = parseTables(sql, [grantTableName, leaseTableName])
    const parsedIndexes = parseIndexes(sql)
    const grantTable = parsedTables.get(grantTableName)
    const leaseTable = parsedTables.get(leaseTableName)
    if (grantTable === undefined || leaseTable === undefined) {
        throw new Error('secret grant tables missing')
    }

    it('creates both tables idempotently with exact columns and checks', () => {
        expectIdempotent(sql)
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_secret_grants"'
        )
        expect(flattened).toContain(
            'CREATE TABLE IF NOT EXISTS "runtime_app_secret_leases"'
        )
        expect(grantTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'service_id',
                'secret_ref',
                'allow_read',
                'allow_rotate',
                'step_up_required',
                'created_by',
                'created_at',
                'updated_at',
            ].sort()
        )
        expect(grantTable.checks).toEqual([
            'runtime_app_secret_grants_secret_ref_check',
        ])
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_secret_grants_secret_ref_check" CHECK (char_length("secret_ref") BETWEEN 1 AND 300)'
        )

        expect(leaseTable.columns).toEqual(
            [
                'id',
                'organization_id',
                'project_id',
                'environment_id',
                'environment',
                'service_id',
                'deployment_id',
                'workload_id',
                'secret_ref',
                'secret_kind',
                'action',
                'status',
                'issued_at',
                'expires_at',
                'revoked_at',
                'used_at',
                'reason',
                'metadata',
                'created_at',
            ].sort()
        )
        expect(leaseTable.checks).toEqual(
            [
                'runtime_app_secret_leases_secret_kind_check',
                'runtime_app_secret_leases_action_check',
                'runtime_app_secret_leases_status_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_secret_leases_secret_kind_check\" CHECK (\"secret_kind\" IN ('environment_variable', 'secret_reference', 'external_provider', 'platform_secret'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_app_secret_leases_action_check" CHECK ("action" IN (\'read\', \'rotate\'))'
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_app_secret_leases_status_check\" CHECK (\"status\" IN ('active', 'used', 'expired', 'revoked', 'failed'))"
        )
        expectNoSecretColumns([grantTable, leaseTable])
    })

    it('creates the COALESCE scope unique index and lookup indexes idempotently', () => {
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_secret_grants_scope_ref_uidx" ON "runtime_app_secret_grants" ('
        )
        for (const column of ['project_id', 'environment_id', 'service_id']) {
            expect(flattened).toContain(
                `COALESCE("${column}", '00000000-0000-0000-0000-000000000000'::uuid)`
            )
        }
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_secret_grants_org_ref_idx" ON "runtime_app_secret_grants" ("organization_id", "secret_ref")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_secret_leases_scope_ref_status_idx" ON "runtime_app_secret_leases" ("organization_id", "service_id", "deployment_id", "secret_ref", "action", "status")'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_app_secret_leases_status_expires_idx" ON "runtime_app_secret_leases" ("status", "expires_at")'
        )
        expect(parsedIndexes.map((index) => index.name).sort()).toEqual(
            [
                'runtime_app_secret_grants_scope_ref_uidx',
                'runtime_app_secret_grants_org_ref_idx',
                'runtime_app_secret_leases_scope_ref_status_idx',
                'runtime_app_secret_leases_status_expires_idx',
            ].sort()
        )
        const scopeUnique = parsedIndexes.find(
            (index) => index.name === 'runtime_app_secret_grants_scope_ref_uidx'
        )
        expect(scopeUnique?.unique).toBe(true)
    })

    it('matches the Drizzle schemas', () => {
        // 0329 additively extends both tables (columns, checks, indexes). Base
        // 0282 parity stays exact above; Drizzle reflects the cumulative schema.
        const additiveSql = migrationSql(
            '_0329_runtime_app_secret_write_bindings'
        )
        const expectedTables = new Map(
            Array.from(parsedTables, ([name, table]) => [
                name,
                {
                    columns: [...table.columns],
                    checks: [...table.checks],
                },
            ])
        )
        for (const match of additiveSql.matchAll(
            /ALTER TABLE "([a-z0-9_]+)"([\s\S]*?);/g
        )) {
            const tableName = match[1] ?? ''
            const body = match[2] ?? ''
            const table = expectedTables.get(tableName)
            if (table === undefined) continue
            for (const column of body.matchAll(
                /ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"/g
            )) {
                table.columns.push(column[1] ?? '')
            }
            for (const constraint of body.matchAll(
                /ADD CONSTRAINT "([a-z0-9_]+)"/g
            )) {
                table.checks.push(constraint[1] ?? '')
            }
        }
        for (const table of expectedTables.values()) {
            table.columns = [...new Set(table.columns)].sort()
            table.checks = [...new Set(table.checks)].sort()
        }
        const expectedIndexes = [...parsedIndexes, ...parseIndexes(additiveSql)]
        expectDrizzleMatchesSql(
            runtimeAppSecretGrants,
            grantTableName,
            expectedTables,
            expectedIndexes
        )
        expectDrizzleMatchesSql(
            runtimeAppSecretLeases,
            leaseTableName,
            expectedTables,
            expectedIndexes
        )
        const scopeUnique = getTableConfig(runtimeAppSecretGrants).indexes.find(
            (index) =>
                index.config.name === 'runtime_app_secret_grants_scope_ref_uidx'
        )
        expect(scopeUnique?.config.unique).toBe(true)
    })
})
