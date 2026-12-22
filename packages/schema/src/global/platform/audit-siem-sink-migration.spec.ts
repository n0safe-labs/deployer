import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    auditSiemCheckpoints,
    auditSiemDeliveries,
    auditSiemSinks,
} from './audit-siem-sink'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0363_audit_siem_sinks')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))

const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0363 audit siem sinks migration', () => {
    it('ships in the global chain at the exact slot after 0357', () => {
        expect(migration?.name).toBe('20261216020400_0363_audit_siem_sinks')
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual(
            [...names].sort((left, right) => left.localeCompare(right))
        )
        const previous = names.findIndex((name) =>
            name.endsWith('_0357_runtime_log_retention')
        )
        const index = names.findIndex((name) =>
            name.endsWith('_0363_audit_siem_sinks')
        )
        expect(previous).toBeGreaterThanOrEqual(0)
        expect(index).toBeGreaterThan(previous)
        expect(names.filter((name) => name.includes('_0363_'))).toEqual([
            '20261216020400_0363_audit_siem_sinks',
        ])
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates sinks, checkpoints and the append-only delivery ledger', () => {
        for (const table of [
            '"audit_siem_sinks"',
            '"audit_siem_checkpoints"',
            '"audit_siem_deliveries"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"audit_siem_sinks_kind_check" CHECK ("kind" IN ('webhook', 'splunk_hec', 'syslog_tcp'))`
        )
        expect(flat).toContain(
            `"audit_siem_sinks_sources_check" CHECK (jsonb_typeof("sources") = 'array' AND jsonb_array_length("sources") BETWEEN 1 AND 2)`
        )
        expect(flat).toContain(`"audit_siem_sinks_retry_check" CHECK (`)
        expect(flat).toContain(
            `"audit_siem_sinks_test_coherence_check" CHECK (`
        )
        expect(flat).toContain(
            `"audit_siem_sinks_scope_name_uidx" ON "audit_siem_sinks" (COALESCE("organization_id", ''), "name")`
        )
        expect(flat).toContain(
            `"audit_siem_sinks_org_enabled_idx" ON "audit_siem_sinks" ("organization_id", "enabled")`
        )
        expect(flat).toContain(
            `"audit_siem_checkpoints_pkey" PRIMARY KEY ("sink_id", "source")`
        )
        expect(flat).toContain(
            `"audit_siem_checkpoints_sink_id_audit_siem_sinks_id_fk" FOREIGN KEY ("sink_id") REFERENCES "audit_siem_sinks"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"audit_siem_checkpoints_source_check" CHECK ("source" IN ('platform_audit', 'auth_audit'))`
        )
        expect(flat).toContain(`"audit_siem_checkpoints_lease_check" CHECK (`)
        expect(flat).toContain(
            `"audit_siem_checkpoints_due_idx" ON "audit_siem_checkpoints" ("next_attempt_at", "sink_id", "source")`
        )
        expect(flat).toContain(
            `"audit_siem_deliveries_sink_id_audit_siem_sinks_id_fk" FOREIGN KEY ("sink_id") REFERENCES "audit_siem_sinks"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"audit_siem_deliveries_batch_attempt_uidx" ON "audit_siem_deliveries" ("sink_id", "source", "batch_key", "attempt")`
        )
        expect(flat).toContain(
            `"audit_siem_deliveries_status_coherence_check" CHECK (`
        )
        expect(flat).toContain(
            `"audit_siem_deliveries_sink_started_idx" ON "audit_siem_deliveries" ("sink_id", "started_at" DESC)`
        )
    })

    it('mirrors every column, check and index in Drizzle', () => {
        expect(getTableConfig(auditSiemSinks).name).toBe('audit_siem_sinks')
        expect(columnsOf(auditSiemSinks)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'organization_id', notNull: false },
                { name: 'name', notNull: true },
                { name: 'kind', notNull: true },
                { name: 'endpoint', notNull: true },
                { name: 'config', notNull: true },
                { name: 'sources', notNull: true },
                { name: 'action_prefixes', notNull: true },
                { name: 'resource_type_prefixes', notNull: true },
                { name: 'credential_sealed', notNull: false },
                { name: 'enabled', notNull: true },
                { name: 'retry_max_attempts', notNull: true },
                { name: 'retry_backoff_base_ms', notNull: true },
                { name: 'retry_backoff_max_ms', notNull: true },
                { name: 'retry_timeout_ms', notNull: true },
                { name: 'batch_size', notNull: true },
                { name: 'last_test_at', notNull: false },
                { name: 'last_test_status', notNull: false },
                { name: 'last_test_error', notNull: false },
                { name: 'created_by', notNull: false },
                { name: 'updated_by', notNull: false },
                { name: 'row_version', notNull: true },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(checkNamesOf(auditSiemSinks)).toEqual(
            expect.arrayContaining([
                'audit_siem_sinks_name_check',
                'audit_siem_sinks_kind_check',
                'audit_siem_sinks_endpoint_check',
                'audit_siem_sinks_config_check',
                'audit_siem_sinks_sources_check',
                'audit_siem_sinks_action_prefixes_check',
                'audit_siem_sinks_resource_prefixes_check',
                'audit_siem_sinks_retry_check',
                'audit_siem_sinks_batch_size_check',
                'audit_siem_sinks_test_status_check',
                'audit_siem_sinks_test_coherence_check',
                'audit_siem_sinks_last_test_error_check',
                'audit_siem_sinks_row_version_check',
            ])
        )
        expect(indexNamesOf(auditSiemSinks)).toEqual(
            expect.arrayContaining([
                'audit_siem_sinks_scope_name_uidx',
                'audit_siem_sinks_org_enabled_idx',
            ])
        )

        expect(getTableConfig(auditSiemCheckpoints).name).toBe(
            'audit_siem_checkpoints'
        )
        expect(columnsOf(auditSiemCheckpoints)).toEqual(
            expect.arrayContaining([
                { name: 'sink_id', notNull: true },
                { name: 'source', notNull: true },
                { name: 'last_delivered_id', notNull: true },
                { name: 'last_delivered_at', notNull: false },
                { name: 'lease_owner', notNull: false },
                { name: 'lease_expires_at', notNull: false },
                { name: 'next_attempt_at', notNull: true },
                { name: 'consecutive_failures', notNull: true },
                { name: 'last_attempt_at', notNull: false },
                { name: 'last_attempt_status', notNull: false },
                { name: 'last_http_status', notNull: false },
                { name: 'last_error', notNull: false },
                { name: 'created_at', notNull: true },
                { name: 'updated_at', notNull: true },
            ])
        )
        expect(
            getTableConfig(auditSiemCheckpoints).primaryKeys.map(
                (entry) => entry.name
            )
        ).toContain('audit_siem_checkpoints_pkey')
        expect(checkNamesOf(auditSiemCheckpoints)).toEqual(
            expect.arrayContaining([
                'audit_siem_checkpoints_source_check',
                'audit_siem_checkpoints_cursor_check',
                'audit_siem_checkpoints_failures_check',
                'audit_siem_checkpoints_lease_check',
                'audit_siem_checkpoints_attempt_status_check',
                'audit_siem_checkpoints_http_status_check',
                'audit_siem_checkpoints_last_error_check',
            ])
        )
        expect(indexNamesOf(auditSiemCheckpoints)).toContain(
            'audit_siem_checkpoints_due_idx'
        )

        expect(getTableConfig(auditSiemDeliveries).name).toBe(
            'audit_siem_deliveries'
        )
        expect(columnsOf(auditSiemDeliveries)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true },
                { name: 'sink_id', notNull: true },
                { name: 'source', notNull: true },
                { name: 'batch_key', notNull: true },
                { name: 'first_event_id', notNull: true },
                { name: 'last_event_id', notNull: true },
                { name: 'event_count', notNull: true },
                { name: 'attempt', notNull: true },
                { name: 'status', notNull: true },
                { name: 'http_status', notNull: false },
                { name: 'error', notNull: false },
                { name: 'started_at', notNull: true },
                { name: 'finished_at', notNull: true },
                { name: 'delivered_at', notNull: false },
                { name: 'created_at', notNull: true },
            ])
        )
        expect(checkNamesOf(auditSiemDeliveries)).toEqual(
            expect.arrayContaining([
                'audit_siem_deliveries_source_check',
                'audit_siem_deliveries_batch_key_check',
                'audit_siem_deliveries_range_check',
                'audit_siem_deliveries_event_count_check',
                'audit_siem_deliveries_attempt_check',
                'audit_siem_deliveries_status_check',
                'audit_siem_deliveries_http_status_check',
                'audit_siem_deliveries_status_coherence_check',
                'audit_siem_deliveries_error_check',
            ])
        )
        expect(indexNamesOf(auditSiemDeliveries)).toEqual(
            expect.arrayContaining([
                'audit_siem_deliveries_batch_attempt_uidx',
                'audit_siem_deliveries_sink_started_idx',
                'audit_siem_deliveries_sink_source_created_idx',
            ])
        )
    })
})
