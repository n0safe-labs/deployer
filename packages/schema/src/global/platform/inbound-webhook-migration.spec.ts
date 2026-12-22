import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    inboundWebhookEndpoints,
    inboundWebhookEvents,
} from './inbound-webhook'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0367_inbound_webhooks')
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
        dataType: column.dataType,
    }))
const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table)
        .indexes.map((entry) => entry.config.name)
        .sort()
const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table)
        .checks.map((entry) => entry.name)
        .sort()

const endpointsConfig = getTableConfig(inboundWebhookEndpoints)
const eventsConfig = getTableConfig(inboundWebhookEvents)

describe('0367 inbound webhooks migration', () => {
    it('ships in the global migration chain as slot 0367 with ordered names', () => {
        expect(migration?.name).toBe('20261216020800_0367_inbound_webhooks')
        expect(rawSql).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const slot = names.findIndex((name) =>
            name.endsWith('_0367_inbound_webhooks')
        )
        const base = names.findIndex((name) =>
            name.endsWith('_0357_runtime_log_retention')
        )
        expect(base).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(base)
    })

    it('creates endpoint and event tables, checks, secret columns and idempotency index idempotently', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "inbound_webhook_endpoints"'
        )
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "inbound_webhook_events"'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain('"secret" text NOT NULL')
        expect(flat).toContain('"previous_secret" text,')
        expect(flat).not.toMatch(/"secret"\s+text[^,]*DEFAULT/)
        expect(flat).toContain(
            `CONSTRAINT "inbound_webhook_endpoints_auth_mode_check" CHECK ("auth_mode" IN ('hmac_sha256', 'bearer'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "inbound_webhook_events_status_check" CHECK ("status" IN ('received', 'verified', 'duplicate', 'rejected', 'unmatched', 'triggered', 'trigger_failed', 'rate_limited'))`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "inbound_webhook_events_endpoint_idempotency_uq" ON "inbound_webhook_events" ("endpoint_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("endpoint_id") REFERENCES "inbound_webhook_endpoints"("id") ON DELETE CASCADE`
        )
    })

    it('widens runbook trigger checks for webhook triggers idempotently', () => {
        expect(flat).toContain(
            `ALTER TABLE "runbooks" DROP CONSTRAINT IF EXISTS "runbooks_trigger_kind_check"`
        )
        expect(flat).toContain(
            `ALTER TABLE "runbooks" ADD CONSTRAINT "runbooks_trigger_kind_check" CHECK ("trigger_kind" IN ('manual', 'alert', 'incident', 'schedule', 'webhook'))`
        )
        expect(flat).toContain(
            `ALTER TABLE "runbook_runs" DROP CONSTRAINT IF EXISTS "runbook_runs_trigger_check"`
        )
        expect(flat).toContain(
            `ALTER TABLE "runbook_runs" ADD CONSTRAINT "runbook_runs_trigger_check" CHECK ("trigger" IN ('manual', 'alert', 'incident', 'schedule', 'webhook'))`
        )
    })

    it('mirrors Drizzle tables, columns, indexes and checks', () => {
        expect(endpointsConfig.name).toBe('inbound_webhook_endpoints')
        expect(eventsConfig.name).toBe('inbound_webhook_events')

        const endpointColumns = columnsOf(inboundWebhookEndpoints)
        for (const name of [
            'id',
            'organization_id',
            'project_id',
            'name',
            'enabled',
            'auth_mode',
            'secret',
            'previous_secret',
            'previous_secret_expires_at',
            'secret_rotated_at',
            'event_types',
            'max_payload_bytes',
            'rate_limit_per_minute',
            'runbook_id',
            'runbook_trigger_config',
            'row_version',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ]) {
            expect(endpointColumns.map((column) => column.name)).toContain(name)
        }
        expect(
            endpointColumns.find((column) => column.name === 'secret')
        ).toMatchObject({
            notNull: true,
            dataType: 'custom',
        })
        expect(
            endpointColumns.find((column) => column.name === 'previous_secret')
        ).toMatchObject({
            notNull: false,
            dataType: 'custom',
        })
        expect(indexNamesOf(inboundWebhookEndpoints)).toEqual([
            'inbound_webhook_endpoints_org_enabled_idx',
            'inbound_webhook_endpoints_org_idx',
            'inbound_webhook_endpoints_runbook_idx',
        ])
        expect(checkNamesOf(inboundWebhookEndpoints)).toEqual([
            'inbound_webhook_endpoints_auth_mode_check',
            'inbound_webhook_endpoints_event_types_check',
            'inbound_webhook_endpoints_max_payload_bytes_check',
            'inbound_webhook_endpoints_name_check',
            'inbound_webhook_endpoints_rate_limit_per_minute_check',
            'inbound_webhook_endpoints_row_version_check',
            'inbound_webhook_endpoints_runbook_trigger_config_check',
        ])

        const eventColumns = columnsOf(inboundWebhookEvents)
        for (const name of [
            'id',
            'endpoint_id',
            'organization_id',
            'event_type',
            'idempotency_key',
            'payload',
            'payload_bytes',
            'status',
            'matched_runbook_id',
            'runbook_run_id',
            'error',
            'source_ip',
            'attempts',
            'next_attempt_at',
            'locked_until',
            'received_at',
            'processed_at',
        ]) {
            expect(eventColumns.map((column) => column.name)).toContain(name)
        }
        expect(indexNamesOf(inboundWebhookEvents)).toEqual([
            'inbound_webhook_events_endpoint_idempotency_uq',
            'inbound_webhook_events_endpoint_received_idx',
            'inbound_webhook_events_org_received_idx',
            'inbound_webhook_events_status_due_idx',
        ])
        expect(checkNamesOf(inboundWebhookEvents)).toEqual([
            'inbound_webhook_events_attempts_check',
            'inbound_webhook_events_error_check',
            'inbound_webhook_events_event_type_check',
            'inbound_webhook_events_idempotency_key_check',
            'inbound_webhook_events_payload_bytes_check',
            'inbound_webhook_events_payload_check',
            'inbound_webhook_events_status_check',
        ])
    })

    it('widens the Drizzle runbook trigger checks to include webhook', () => {
        // `runbook.ts` imports project/deployment which resolves workspace
        // packages by build output; keep this schema package spec dependency-free
        // and assert the Drizzle source directly.
        const runbookSource = readFileSync(
            new URL('../runtime/runbook.ts', import.meta.url),
            'utf8'
        )
        expect(runbookSource).toContain("'schedule',\n    'webhook',")
        expect(runbookSource).toContain(
            "runbooks_trigger_kind_check',\n            sql`${table.triggerKind} in ('manual', 'alert', 'incident', 'schedule', 'webhook')`"
        )
        expect(runbookSource).toContain(
            "runbook_runs_trigger_check',\n            sql`${table.trigger} in ('manual', 'alert', 'incident', 'schedule', 'webhook')`"
        )
    })
})
