import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    runtimeAuditCheckpoints,
    runtimeAuditExports,
    runtimeAuditRetentionPolicies,
    runtimeQuotaPolicies,
} from './runtime-governance'

const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0290_runtime_governance')
)
if (migration === undefined) {
    throw new Error('migration 0290_runtime_governance is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

const TABLES = [
    'runtime_quota_policies',
    'runtime_audit_retention_policies',
    'runtime_audit_checkpoints',
    'runtime_audit_exports',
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
                body.matchAll(/CONSTRAINT "([a-z0-9_]+_check)"/g),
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

describe('0290 runtime governance migration', () => {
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
            expect(parsedTables.get(table)?.columns.length).toBeGreaterThan(5)
        }
    })

    it('defines quota scopes, limits jsonb, revision and active scope unique index', () => {
        const table = parsedTables.get('runtime_quota_policies')
        expect(table?.checks).toEqual(
            [
                'runtime_quota_policies_limits_object_check',
                'runtime_quota_policies_revision_check',
                'runtime_quota_policies_scope_check',
                'runtime_quota_policies_scope_kind_check',
            ].sort()
        )
        expect(flattened).toContain(
            "CONSTRAINT \"runtime_quota_policies_scope_kind_check\" CHECK (\"scope_kind\" IN ('organization', 'project', 'environment', 'service', 'workload'))"
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_quota_policies_limits_object_check" CHECK (jsonb_typeof("limits") = \'object\')'
        )
        expect(flattened).toContain(
            'CONSTRAINT "runtime_quota_policies_scope_check" CHECK ( ("scope_kind" = \'organization\''
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_quota_policies_active_scope_uidx" ON "runtime_quota_policies" ("organization_id", "scope_kind", COALESCE("project_id"::text, \'\'), COALESCE("environment_id", \'\'), COALESCE("service_id", \'\'), COALESCE("workload_id", \'\'), COALESCE("scope_ref", \'\')) WHERE "enabled" = true'
        )
        expect(parsedIndexes).toContainEqual({
            unique: true,
            name: 'runtime_quota_policies_active_scope_uidx',
            table: 'runtime_quota_policies',
        })
        expect(parsedIndexes.map((index) => index.name)).toContain(
            'runtime_quota_policies_org_idx'
        )
    })

    it('defines retention policy scope, positive bounds and metadata mirror checks', () => {
        expect(
            parsedTables.get('runtime_audit_retention_policies')?.checks
        ).toEqual(
            [
                'runtime_audit_retention_policies_limits_present_check',
                'runtime_audit_retention_policies_max_age_check',
                'runtime_audit_retention_policies_max_bytes_check',
                'runtime_audit_retention_policies_max_events_check',
                'runtime_audit_retention_policies_node_id_check',
                'runtime_audit_retention_policies_revision_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_audit_retention_policies_active_scope_uidx" ON "runtime_audit_retention_policies" ("organization_id", COALESCE("node_id", \'\')) WHERE "enabled" = true'
        )
        expect(parsedTables.get('runtime_audit_checkpoints')?.checks).toEqual(
            [
                'runtime_audit_checkpoints_checkpoint_id_check',
                'runtime_audit_checkpoints_digest_check',
                'runtime_audit_checkpoints_head_hash_check',
                'runtime_audit_checkpoints_head_seq_check',
                'runtime_audit_checkpoints_node_id_check',
            ].sort()
        )
        expect(flattened).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "runtime_audit_checkpoints_node_checkpoint_uidx" ON "runtime_audit_checkpoints" ("organization_id", "node_id", "checkpoint_id")'
        )
        expect(parsedTables.get('runtime_audit_exports')?.checks).toEqual(
            [
                'runtime_audit_exports_content_hash_check',
                'runtime_audit_exports_event_count_check',
                'runtime_audit_exports_metadata_object_check',
                'runtime_audit_exports_node_id_check',
                'runtime_audit_exports_range_check',
            ].sort()
        )
        expect(
            parsedTables.get('runtime_audit_exports')?.columns
        ).not.toContain('jsonl')
    })

    it('matches every Drizzle table name, columns, checks and indexes', () => {
        const tables = [
            [runtimeQuotaPolicies, 'runtime_quota_policies'],
            [runtimeAuditRetentionPolicies, 'runtime_audit_retention_policies'],
            [runtimeAuditCheckpoints, 'runtime_audit_checkpoints'],
            [runtimeAuditExports, 'runtime_audit_exports'],
        ] as const
        for (const [table, name] of tables) {
            const parsed = parsedTables.get(name)
            const config = getTableConfig(table)
            expect(getTableName(table)).toBe(name)
            expect(config.columns.map((column) => column.name).sort()).toEqual(
                parsed?.columns
            )
            expect(config.checks.map((check) => check.name).sort()).toEqual(
                parsed?.checks
            )
            const sqlIndexNames = parsedIndexes
                .filter((index) => index.table === name)
                .map((index) => index.name)
                .sort()
            expect(
                config.indexes.map((index) => index.config.name).sort()
            ).toEqual(sqlIndexNames)
        }
    })
})
