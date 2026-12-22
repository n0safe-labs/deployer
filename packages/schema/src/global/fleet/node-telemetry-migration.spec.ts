import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { nodeTelemetryIngests, nodeTelemetrySnapshots } from './node-telemetry'

const migrationName = '20261216020000_0359_node_telemetry_inventory'
const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((entry) => entry.name === migrationName)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const snapshotConfig = getTableConfig(nodeTelemetrySnapshots)
const ingestConfig = getTableConfig(nodeTelemetryIngests)

const names = (items: readonly unknown[]) =>
    items
        .map((item) => {
            const entry = item as {
                name?: string
                config?: { name?: string }
            }
            return entry.name ?? entry.config?.name ?? ''
        })
        .sort()

describe('0359 node telemetry inventory migration', () => {
    it('ships in slot 0359 with ordered unique migration names', () => {
        expect(migration?.name).toBe(migrationName)
        expect(rawSql).toContain('--> statement-breakpoint')
        const list = migrations.map((entry) => entry.name)
        expect(new Set(list).size).toBe(list.length)
        expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b)))
        const slot = list.indexOf(migrationName)
        expect(slot).toBeGreaterThanOrEqual(0)
        expect(
            list.findIndex((name) =>
                name.endsWith('_0357_runtime_log_retention')
            )
        ).toBeLessThan(slot)
        expect(list.filter((name) => name.includes('_0359_'))).toEqual([
            migrationName,
        ])
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('creates snapshots and the ingest ledger with bounds, uniqueness and redaction columns', () => {
        for (const table of [
            '"node_telemetry_snapshots"',
            '"node_telemetry_ingests"',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
        }
        expect(flat).toContain(
            `"node_telemetry_snapshots_source_check" CHECK ("source" = 'node-agent')`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_payload_hash_check" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_payload_bytes_check" CHECK ("payload_bytes" BETWEEN 1 AND 262144)`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_idempotency_key_check" CHECK ("idempotency_key" ~ '^node-telemetry:[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_payload_check" CHECK (jsonb_typeof("payload") = 'object' AND octet_length("payload"::text) <= 262144)`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_gpus_check" CHECK (jsonb_typeof("gpus") = 'object' AND jsonb_typeof("gpus"->'available') = 'boolean')`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_redacted_fields_check" CHECK (jsonb_typeof("redacted_fields") = 'array' AND jsonb_array_length("redacted_fields") <= 64)`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_org_idempotency_uniq" ON "node_telemetry_snapshots" ("organization_id", "idempotency_key")`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_org_node_collected_hash_uniq" ON "node_telemetry_snapshots" ("organization_id", "node_id", "collected_at", "payload_hash")`
        )
        expect(flat).toContain(
            `"node_telemetry_snapshots_org_node_latest_idx" ON "node_telemetry_snapshots" ("organization_id", "node_id", "collected_at" DESC, "received_at" DESC)`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("node_id") REFERENCES "cluster_nodes"("node_id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"node_telemetry_ingests_outcome_check" CHECK ("outcome" IN ('accepted', 'duplicate', 'rejected'))`
        )
        expect(flat).toContain(
            `"node_telemetry_ingests_refusal_coherence_check" CHECK (("outcome" = 'rejected' AND "refusal_code" IS NOT NULL) OR ("outcome" <> 'rejected' AND "refusal_code" IS NULL))`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("snapshot_id") REFERENCES "node_telemetry_snapshots"("id") ON DELETE set null`
        )
        // No secret columns are introduced by this migration.
        const snapshotDdl = flat.slice(
            flat.indexOf(
                'CREATE TABLE IF NOT EXISTS "node_telemetry_snapshots"'
            ),
            flat.indexOf('CREATE TABLE IF NOT EXISTS "node_telemetry_ingests"')
        )
        expect(snapshotDdl).not.toMatch(
            /"(password|secret|token|api_key|credential|private_key)"/i
        )
    })

    it('mirrors every Drizzle column, index and check', () => {
        expect(snapshotConfig.name).toBe('node_telemetry_snapshots')
        expect(ingestConfig.name).toBe('node_telemetry_ingests')

        expect(names(snapshotConfig.columns)).toEqual([
            'agent_identity',
            'agent_version',
            'collected_at',
            'cpu',
            'disks',
            'expires_at',
            'gpus',
            'id',
            'idempotency_key',
            'memory',
            'network_interfaces',
            'node_id',
            'organization_id',
            'os',
            'payload',
            'payload_bytes',
            'payload_hash',
            'received_at',
            'redacted_fields',
            'schema_version',
            'source',
            'stale_after',
        ])
        expect(names(snapshotConfig.indexes)).toEqual([
            'node_telemetry_snapshots_expires_idx',
            'node_telemetry_snapshots_node_received_idx',
            'node_telemetry_snapshots_org_idempotency_uniq',
            'node_telemetry_snapshots_org_node_collected_hash_uniq',
            'node_telemetry_snapshots_org_node_latest_idx',
            'node_telemetry_snapshots_org_received_idx',
        ])
        expect(names(snapshotConfig.checks)).toEqual([
            'node_telemetry_snapshots_agent_identity_check',
            'node_telemetry_snapshots_agent_version_check',
            'node_telemetry_snapshots_cpu_check',
            'node_telemetry_snapshots_disks_check',
            'node_telemetry_snapshots_gpus_check',
            'node_telemetry_snapshots_idempotency_key_check',
            'node_telemetry_snapshots_memory_check',
            'node_telemetry_snapshots_network_interfaces_check',
            'node_telemetry_snapshots_node_id_check',
            'node_telemetry_snapshots_organization_id_check',
            'node_telemetry_snapshots_os_check',
            'node_telemetry_snapshots_payload_bytes_check',
            'node_telemetry_snapshots_payload_check',
            'node_telemetry_snapshots_payload_hash_check',
            'node_telemetry_snapshots_redacted_fields_check',
            'node_telemetry_snapshots_schema_version_check',
            'node_telemetry_snapshots_source_check',
            'node_telemetry_snapshots_time_window_check',
        ])
        expect(names(ingestConfig.columns)).toEqual([
            'agent_identity',
            'id',
            'idempotency_key',
            'node_id',
            'organization_id',
            'outcome',
            'payload_bytes',
            'payload_hash',
            'reason',
            'received_at',
            'redacted_fields',
            'refusal_code',
            'snapshot_id',
        ])
        expect(names(ingestConfig.indexes)).toEqual([
            'node_telemetry_ingests_idempotency_idx',
            'node_telemetry_ingests_node_received_idx',
            'node_telemetry_ingests_org_received_idx',
            'node_telemetry_ingests_outcome_received_idx',
        ])
        expect(names(ingestConfig.checks)).toEqual([
            'node_telemetry_ingests_agent_identity_check',
            'node_telemetry_ingests_idempotency_key_check',
            'node_telemetry_ingests_node_id_check',
            'node_telemetry_ingests_organization_id_check',
            'node_telemetry_ingests_outcome_check',
            'node_telemetry_ingests_payload_bytes_check',
            'node_telemetry_ingests_payload_hash_check',
            'node_telemetry_ingests_reason_check',
            'node_telemetry_ingests_redacted_fields_check',
            'node_telemetry_ingests_refusal_code_check',
            'node_telemetry_ingests_refusal_coherence_check',
        ])
    })
})
