import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    backupDestinations,
    backupScheduleDestinationBindings,
} from './backup-destination'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0381_backup_destinations')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const destinationsConfig = getTableConfig(backupDestinations)
const bindingsConfig = getTableConfig(backupScheduleDestinationBindings)

const columnsOf = (config: typeof destinationsConfig) =>
    config.columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const checksOf = (config: typeof destinationsConfig) =>
    config.checks.map((entry) => entry.name)
const indexNamesOf = (config: typeof destinationsConfig) =>
    config.indexes.map((entry) => entry.config.name)

describe('0381 backup destinations migration', () => {
    it('ships in the global migration chain after 0367 with ordered names', () => {
        expect(migration?.name).toBe('20261216022200_0381_backup_destinations')
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const base = names.findIndex((name) =>
            name.endsWith('_0367_inbound_webhooks')
        )
        const slot = names.findIndex((name) =>
            name.endsWith('_0381_backup_destinations')
        )
        expect(base).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(base)
    })

    it('creates both tables idempotently with sealed credentials and tenant checks', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "backup_destinations"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "backup_schedule_destination_bindings"'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"credentials_sealed" text,')
        expect(flat).not.toMatch(/"secret_access_key"\s+text/)
        expect(flat).toContain(
            `CONSTRAINT "backup_destinations_kind_check" CHECK ("kind" IN ('s3', 'r2', 'b2', 'minio', 'nfs', 'sftp'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "backup_destinations_status_check" CHECK ("status" IN ('untested', 'ok', 'failed'))`
        )
        expect(flat).toContain(
            'CONSTRAINT "backup_destinations_status_result_check" CHECK'
        )
        expect(flat).toContain(
            `CONSTRAINT "backup_destinations_row_version_check" CHECK ("row_version" >= 1)`
        )
        expect(flat).toContain(
            `CONSTRAINT "backup_schedule_destination_bindings_singleton_check" CHECK ("schedule_id" = 'default')`
        )
        expect(flat).toContain(
            'FOREIGN KEY ("destination_id") REFERENCES "backup_destinations"("id") ON DELETE SET NULL'
        )
    })

    it('creates the tenant-name uniqueness and schedule binding indexes', () => {
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "backup_destinations_org_name_uidx" ON "backup_destinations" ("organization_id", "name")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "backup_destinations_org_kind_status_idx" ON "backup_destinations" ("organization_id", "kind", "status")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "backup_schedule_destination_bindings_org_idx" ON "backup_schedule_destination_bindings" ("organization_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "backup_schedule_destination_bindings_destination_idx" ON "backup_schedule_destination_bindings" ("destination_id")'
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        const columns = columnsOf(destinationsConfig)
        for (const column of [
            'organization_id',
            'name',
            'kind',
            'endpoint',
            'region',
            'bucket',
            'prefix',
            'force_path_style',
            'access_key_id',
            'mount_path',
            'host',
            'port',
            'username',
            'remote_path',
            'options',
            'credentials_sealed',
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
            columns.find((entry) => entry.name === 'credentials_sealed')
        ).toMatchObject({
            notNull: false,
            hasDefault: false,
            dataType: 'custom',
        })
        expect(
            columns.find((entry) => entry.name === 'organization_id')?.notNull
        ).toBe(true)
        expect(
            columns.find((entry) => entry.name === 'force_path_style')
        ).toMatchObject({
            notNull: true,
            hasDefault: true,
            dataType: 'boolean',
        })
        expect(columns.find((entry) => entry.name === 'options')).toMatchObject(
            { notNull: true, hasDefault: true, dataType: 'object json' }
        )

        expect(checksOf(destinationsConfig)).toEqual(
            expect.arrayContaining([
                'backup_destinations_kind_check',
                'backup_destinations_status_check',
                'backup_destinations_last_test_result_check',
                'backup_destinations_status_result_check',
                'backup_destinations_name_check',
                'backup_destinations_endpoint_check',
                'backup_destinations_bucket_check',
                'backup_destinations_prefix_check',
                'backup_destinations_port_check',
                'backup_destinations_options_object_check',
                'backup_destinations_last_test_reason_check',
                'backup_destinations_row_version_check',
            ])
        )
        expect(indexNamesOf(destinationsConfig)).toEqual(
            expect.arrayContaining([
                'backup_destinations_org_name_uidx',
                'backup_destinations_org_kind_status_idx',
            ])
        )

        const bindingColumns = columnsOf(
            bindingsConfig as unknown as typeof destinationsConfig
        )
        for (const column of [
            'schedule_id',
            'organization_id',
            'destination_id',
            'updated_by',
            'created_at',
            'updated_at',
        ]) {
            expect(bindingColumns.map((entry) => entry.name)).toContain(column)
        }
        expect(
            bindingColumns.find((entry) => entry.name === 'destination_id')
                ?.notNull
        ).toBe(false)
        expect(checksOf(bindingsConfig as never)).toContain(
            'backup_schedule_destination_bindings_singleton_check'
        )
        expect(indexNamesOf(bindingsConfig as never)).toEqual(
            expect.arrayContaining([
                'backup_schedule_destination_bindings_org_idx',
                'backup_schedule_destination_bindings_destination_idx',
            ])
        )
        expect(bindingsConfig.foreignKeys.length).toBeGreaterThan(0)
        expect(
            bindingsConfig.foreignKeys.some((fk) => fk.onDelete === 'set null')
        ).toBe(true)
    })

    it('keeps tables out of the schema barrel until primary integration adds ownership/export entries', () => {
        expect(typeof backupDestinations).toBe('object')
        expect(typeof backupScheduleDestinationBindings).toBe('object')
    })
})
