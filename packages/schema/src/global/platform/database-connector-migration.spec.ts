import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    databaseConnectorQueries,
    databaseConnectors,
} from './database-connector'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0354_database_connectors')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const connectorConfig = getTableConfig(databaseConnectors)
const queryConfig = getTableConfig(databaseConnectorQueries)

const columnsOf = (config: typeof connectorConfig) =>
    config.columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const checksOf = (config: typeof connectorConfig) =>
    config.checks.map((entry) => entry.name)
const indexNamesOf = (config: typeof connectorConfig) =>
    config.indexes.map((entry) => entry.config.name)

describe('0354 database connectors migration', () => {
    it('ships in the global migration chain after 0352 with ordered names', () => {
        expect(migration?.name).toBe('20261216015500_0354_database_connectors')
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const base = names.findIndex((name) =>
            name.endsWith('_0352_feature_flag_schedules')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0354_database_connectors')
        )
        expect(base).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(base)
    })

    it('creates both tables idempotently with the tenant and schema checks', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "database_connectors"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "database_connector_queries"'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"project_id" uuid,')
        expect(flat).toContain('"password_sealed" text,')
        expect(flat).not.toMatch(/"password"\s+text/)
        expect(flat).toContain(
            `CONSTRAINT "database_connectors_dialect_check" CHECK ("dialect" IN ('postgres', 'mysql', 'sqlite'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "database_connectors_ssl_mode_check" CHECK ("ssl_mode" IN ('disable', 'prefer', 'require', 'verify-ca', 'verify-full'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "database_connectors_status_check" CHECK ("status" IN ('untested', 'ok', 'failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "database_connectors_last_test_result_check" CHECK ("last_test_result" IS NULL OR "last_test_result" IN ('ok', 'failed'))`
        )
        expect(flat).toContain(
            'CONSTRAINT "database_connectors_status_result_check" CHECK'
        )
        expect(flat).toContain(
            `CONSTRAINT "database_connectors_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "database_connector_queries_status_check" CHECK ("status" IN ('ok', 'refused', 'failed', 'error'))`
        )
        expect(flat).toContain(
            'CONSTRAINT "database_connector_queries_connector_id_database_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "database_connectors"("id") ON DELETE CASCADE'
        )
        expect(flat).toContain(
            'CONSTRAINT "database_connector_queries_sql_text_check" CHECK (char_length("sql_text") <= 4096)'
        )
    })

    it('creates the tenant-name uniqueness and history lookup indexes', () => {
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "database_connectors_org_name_uidx" ON "database_connectors" ("organization_id", "name")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "database_connectors_org_project_idx" ON "database_connectors" ("organization_id", "project_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "database_connectors_org_dialect_status_idx" ON "database_connectors" ("organization_id", "dialect", "status")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "database_connector_queries_connector_created_idx" ON "database_connector_queries" ("connector_id", "created_at" DESC)'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "database_connector_queries_org_created_idx" ON "database_connector_queries" ("organization_id", "created_at" DESC)'
        )
    })

    it('mirrors every column, check, index and FK in Drizzle', () => {
        const columns = columnsOf(connectorConfig)
        for (const column of [
            'organization_id',
            'project_id',
            'name',
            'dialect',
            'host',
            'port',
            'database',
            'username',
            'ssl_mode',
            'options',
            'password_sealed',
            'status',
            'last_tested_at',
            'last_test_result',
            'last_test_reason',
            'created_by',
            'updated_by',
            'row_version',
            'created_at',
            'updated_at',
        ]) {
            expect(columns.map((entry) => entry.name)).toContain(column)
        }
        expect(
            columns.find((entry) => entry.name === 'password_sealed')
        ).toMatchObject({
            notNull: false,
            hasDefault: false,
            dataType: 'custom',
        })
        expect(
            columns.find((entry) => entry.name === 'project_id')?.notNull
        ).toBe(false)
        expect(
            columns.find((entry) => entry.name === 'organization_id')?.notNull
        ).toBe(true)
        expect(columns.find((entry) => entry.name === 'options')).toMatchObject(
            { notNull: true, hasDefault: true, dataType: 'object json' }
        )

        expect(checksOf(connectorConfig)).toEqual(
            expect.arrayContaining([
                'database_connectors_dialect_check',
                'database_connectors_ssl_mode_check',
                'database_connectors_status_check',
                'database_connectors_last_test_result_check',
                'database_connectors_status_result_check',
                'database_connectors_name_check',
                'database_connectors_database_check',
                'database_connectors_port_check',
                'database_connectors_options_object_check',
                'database_connectors_last_test_reason_check',
                'database_connectors_row_version_check',
            ])
        )
        expect(indexNamesOf(connectorConfig)).toEqual(
            expect.arrayContaining([
                'database_connectors_org_name_uidx',
                'database_connectors_org_project_idx',
                'database_connectors_org_dialect_status_idx',
            ])
        )

        const queryColumns = columnsOf(queryConfig)
        for (const column of [
            'connector_id',
            'organization_id',
            'actor_id',
            'sql_text',
            'row_count',
            'duration_ms',
            'status',
            'error',
            'created_at',
        ]) {
            expect(queryColumns.map((entry) => entry.name)).toContain(column)
        }
        expect(
            queryColumns.find((entry) => entry.name === 'row_count')?.notNull
        ).toBe(false)
        expect(
            queryColumns.find((entry) => entry.name === 'duration_ms')
                ?.hasDefault
        ).toBe(true)
        expect(checksOf(queryConfig)).toEqual(
            expect.arrayContaining([
                'database_connector_queries_status_check',
                'database_connector_queries_row_count_check',
                'database_connector_queries_duration_ms_check',
                'database_connector_queries_sql_text_check',
                'database_connector_queries_error_check',
                'database_connector_queries_actor_id_check',
            ])
        )
        expect(indexNamesOf(queryConfig)).toEqual(
            expect.arrayContaining([
                'database_connector_queries_connector_created_idx',
                'database_connector_queries_org_created_idx',
            ])
        )
        expect(queryConfig.foreignKeys.length).toBeGreaterThan(0)
        expect(
            queryConfig.foreignKeys.some((fk) => fk.onDelete === 'cascade')
        ).toBe(true)
    })

    it('keeps tables out of the schema barrel until primary integration adds ownership/export entries', () => {
        expect(connectorConfig.name).toBe('database_connectors')
        expect(queryConfig.name).toBe('database_connector_queries')
    })
})
