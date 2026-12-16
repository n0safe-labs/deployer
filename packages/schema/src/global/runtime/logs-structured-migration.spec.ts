import { readFileSync } from 'node:fs'

import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeLogs } from './logs'

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) => candidate.name.endsWith('_0273_runtime_logs_structured')
)
if (migration === undefined) {
    throw new Error('migration 0273_runtime_logs_structured is missing')
}
const sql = readFileSync(migration.sqlPath, 'utf8')
const flattened = flat(sql)

const ORIGINAL_COLUMNS = [
    'id',
    'fingerprint',
    'container_id',
    'container_name',
    'node_id',
    'service_id',
    'project_id',
    'deployment_id',
    'environment',
    'stream',
    'level',
    'message',
    'occurred_at',
    'received_at',
] as const

const NEW_COLUMNS = [
    'fields',
    'traceparent',
    'trace_id',
    'span_id',
    'organization_id',
    'source',
] as const

const NEW_INDEXES = [
    'runtime_logs_deployment_occurred_id_idx',
    'runtime_logs_service_env_occurred_idx',
    'runtime_logs_org_service_occurred_idx',
    'runtime_logs_fields_gin_idx',
] as const

const ORIGINAL_INDEXES = [
    'runtime_logs_fingerprint_uniq',
    'runtime_logs_service_occurred_idx',
    'runtime_logs_deployment_occurred_idx',
    'runtime_logs_container_occurred_idx',
    'runtime_logs_node_occurred_idx',
    'runtime_logs_occurred_idx',
    'runtime_logs_service_occurred_id_idx',
] as const

describe('0273 runtime logs structured migration', () => {
    it('adds every structured column idempotently', () => {
        for (const column of NEW_COLUMNS) {
            expect(flattened).toMatch(
                new RegExp(
                    `ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "${column}"`
                )
            )
        }
        expect(flattened).toContain(
            'ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT \'container\' NOT NULL'
        )
        expect(flattened).toContain(
            'ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "fields" jsonb'
        )
        const added = Array.from(
            sql.matchAll(
                /ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"/g
            ),
            (match) => match[1]
        )
        expect(added.sort()).toEqual([...NEW_COLUMNS].sort())
        expect(sql).toContain('--> statement-breakpoint')
    })

    it('creates the new explorer and lookup indexes idempotently', () => {
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_logs_deployment_occurred_id_idx" ON "runtime_logs" ("deployment_id", "occurred_at" DESC, "id" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_logs_service_env_occurred_idx" ON "runtime_logs" ("service_id", "environment", "occurred_at" DESC, "id" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_logs_org_service_occurred_idx" ON "runtime_logs" ("organization_id", "service_id", "occurred_at" DESC)'
        )
        expect(flattened).toContain(
            'CREATE INDEX IF NOT EXISTS "runtime_logs_fields_gin_idx" ON "runtime_logs" USING gin ("fields" jsonb_path_ops)'
        )
        const indexNames = Array.from(
            sql.matchAll(
                /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "([a-z0-9_]+)"/g
            ),
            (match) => match[1]
        )
        expect(indexNames.sort()).toEqual([...NEW_INDEXES].sort())
    })

    it('installs the idempotent log-change notify function and trigger', () => {
        expect(flattened).toContain(
            'CREATE OR REPLACE FUNCTION "deployer_notify_runtime_logs_change"()'
        )
        expect(flattened).toContain('RETURNS trigger')
        expect(flattened).toContain('LANGUAGE plpgsql')
        expect(sql).toContain(
            "PERFORM pg_notify('deployer_runtime_logs_changes', TG_TABLE_NAME);"
        )
        expect(flattened).toContain(
            'DROP TRIGGER IF EXISTS "runtime_logs_change_notify" ON "runtime_logs";'
        )
        expect(flattened).toContain(
            'CREATE TRIGGER "runtime_logs_change_notify" AFTER INSERT OR UPDATE OR DELETE ON "runtime_logs" FOR EACH STATEMENT EXECUTE FUNCTION "deployer_notify_runtime_logs_change"();'
        )
        expect(flattened.match(/CREATE TRIGGER/g)).toHaveLength(1)
    })
})

describe('runtime logs Drizzle schema', () => {
    const config = getTableConfig(runtimeLogs)

    it('matches the SQL table and full column list', () => {
        expect(getTableName(runtimeLogs)).toBe('runtime_logs')
        const expected = [...ORIGINAL_COLUMNS, ...NEW_COLUMNS].sort()
        expect(config.columns.map((column) => column.name).sort()).toEqual(
            expected
        )
        for (const column of NEW_COLUMNS) {
            expect(
                config.columns.some((entry) => entry.name === column),
                `${column} must exist in Drizzle`
            ).toBe(true)
        }
        const added = Array.from(
            sql.matchAll(
                /ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "([a-z0-9_]+)"/g
            ),
            (match) => match[1]
        ).sort()
        const originalPresent = config.columns
            .map((column) => column.name)
            .filter((name) => !added.includes(name))
            .sort()
        expect(originalPresent).toEqual([...ORIGINAL_COLUMNS].sort())
    })

    it('declares structured fields, trace columns and source default', () => {
        expect(runtimeLogs.fields.name).toBe('fields')
        expect(runtimeLogs.fields.notNull).toBe(false)
        expect(runtimeLogs.traceparent.name).toBe('traceparent')
        expect(runtimeLogs.traceId.name).toBe('trace_id')
        expect(runtimeLogs.spanId.name).toBe('span_id')
        expect(runtimeLogs.organizationId.name).toBe('organization_id')
        expect(runtimeLogs.source.name).toBe('source')
        expect(runtimeLogs.source.notNull).toBe(true)
        expect(runtimeLogs.source.default).toBe('container')
    })

    it('declares every old and new index with matching names', () => {
        const expected = [...ORIGINAL_INDEXES, ...NEW_INDEXES].sort()
        expect(config.indexes.map((index) => index.config.name).sort()).toEqual(
            expected
        )
        const gin = config.indexes.find(
            (index) => index.config.name === 'runtime_logs_fields_gin_idx'
        )
        expect(gin?.config.method).toBe('gin')
        expect(config.checks).toEqual([])
    })
})
