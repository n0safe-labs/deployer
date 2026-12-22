import { existsSync, readFileSync } from 'node:fs'
import { dirname, basename } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    otlpTraceIngestAudits,
    otlpTraceSpans,
    type OtlpTraceIngestAuditInsert,
    type OtlpTraceIngestAuditRow,
    type OtlpTraceIngestOutcome,
    type OtlpTraceSpanInsert,
    type OtlpTraceSpanKind,
    type OtlpTraceSpanRow,
    type OtlpTraceSpanStatus,
} from './otlp-trace'

const MIGRATION_NAME = '20261216015400_0353_otlp_trace_store'
const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find(
    (candidate) => candidate.name === MIGRATION_NAME
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const spanConfig = getTableConfig(otlpTraceSpans)
const auditConfig = getTableConfig(otlpTraceIngestAudits)

describe('H08 0353 OTLP trace store migration', () => {
    it('ships in its own folder after 0352 with ordered unique names', () => {
        expect(migration).toBeDefined()
        expect(migration === undefined ? '' : basename(migration.sqlPath)).toBe(
            'migration.sql'
        )
        expect(
            migration === undefined ? '' : basename(dirname(migration.sqlPath))
        ).toBe(MIGRATION_NAME)
        expect(
            existsSync(
                `${dirname(dirname(migration?.sqlPath ?? ''))}/${MIGRATION_NAME}/migration.sql`
            )
        ).toBe(true)
        expect(raw).toContain('--> statement-breakpoint')
        const names = migrations.map((candidate) => candidate.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const index = names.indexOf(MIGRATION_NAME)
        expect(
            names.findIndex((entry) =>
                entry.endsWith('_0352_feature_flag_schedules')
            )
        ).toBeLessThan(index)
        expect(names.findIndex((entry) => entry < MIGRATION_NAME) >= 0).toBe(
            true
        )
    })

    it('creates otlp_trace_spans with tenant, OTLP and check constraints idempotently', () => {
        expect(flat).toContain('CREATE TABLE IF NOT EXISTS "otlp_trace_spans"')
        for (const column of [
            'id',
            'organization_id',
            'project_id',
            'service_id',
            'deployment_id',
            'environment',
            'service_name',
            'resource_attributes',
            'scope_name',
            'scope_version',
            'trace_id',
            'span_id',
            'parent_span_id',
            'name',
            'kind',
            'started_at',
            'ended_at',
            'status',
            'attributes',
            'events',
            'links',
            'ingested_at',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
        expect(flat).toContain(
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL'
        )
        expect(flat).toContain('"organization_id" text NOT NULL')
        expect(flat).toContain(
            '"resource_attributes" jsonb DEFAULT \'{}\'::jsonb NOT NULL'
        )
        expect(flat).toContain(
            '"attributes" jsonb DEFAULT \'{}\'::jsonb NOT NULL'
        )
        expect(flat).toContain('"events" jsonb DEFAULT \'[]\'::jsonb NOT NULL')
        expect(flat).toContain('"links" jsonb DEFAULT \'[]\'::jsonb NOT NULL')
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_spans_trace_id_check" CHECK ("trace_id" ~ \'^[0-9a-f]{32}$\')'
        )
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_spans_span_id_check" CHECK ("span_id" ~ \'^[0-9a-f]{16}$\')'
        )
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_spans_parent_span_id_check" CHECK ("parent_span_id" IS NULL OR "parent_span_id" ~ \'^[0-9a-f]{16}$\')'
        )
        expect(flat).toContain(
            `CONSTRAINT "otlp_trace_spans_kind_check" CHECK ("kind" IN ('internal', 'server', 'client', 'producer', 'consumer', 'unknown'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "otlp_trace_spans_status_check" CHECK ("status" IN ('ok', 'error', 'unset'))`
        )
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_spans_time_window_check" CHECK ("ended_at" >= "started_at")'
        )
        expect(flat).toContain(
            'CHECK (jsonb_typeof("attributes") = \'object\')'
        )
        expect(flat).toContain('CHECK (jsonb_typeof("events") = \'array\')')
        expect(flat).toContain('CHECK (jsonb_typeof("links") = \'array\')')
    })

    it('creates dedupe, lookup and GIN indexes idempotently', () => {
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "otlp_trace_spans_org_trace_span_uidx" ON "otlp_trace_spans" ("organization_id", "trace_id", "span_id")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_trace_started_idx" ON "otlp_trace_spans" ("organization_id", "trace_id", "started_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_started_idx" ON "otlp_trace_spans" ("organization_id", "started_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_service_started_idx" ON "otlp_trace_spans" ("organization_id", "service_name", "started_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_service_id_started_idx" ON "otlp_trace_spans" ("organization_id", "service_id", "started_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_status_started_idx" ON "otlp_trace_spans" ("organization_id", "status", "started_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_attributes_gin_idx" ON "otlp_trace_spans" USING gin ("attributes")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_spans_resource_attributes_gin_idx" ON "otlp_trace_spans" USING gin ("resource_attributes")'
        )
    })

    it('creates the nullable ingest audit trail with outcome checks and indexes', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "otlp_trace_ingest_audits"'
        )
        for (const column of [
            'id',
            'organization_id',
            'project_id',
            'service_id',
            'deployment_id',
            'outcome',
            'reason',
            'span_count',
            'rejected_span_count',
            'received_at',
        ]) {
            expect(flat).toContain(`"${column}"`)
        }
        expect(flat).toContain('"organization_id" text,')
        expect(flat).toContain('"service_id" text,')
        expect(flat).toContain(
            "CONSTRAINT \"otlp_trace_ingest_audits_outcome_check\" CHECK (\"outcome\" IN ('accepted', 'partial', 'rejected', 'auth_refused', 'unavailable'))"
        )
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_ingest_audits_span_count_check" CHECK ("span_count" >= 0)'
        )
        expect(flat).toContain(
            'CONSTRAINT "otlp_trace_ingest_audits_rejected_span_count_check" CHECK ("rejected_span_count" >= 0)'
        )
        expect(flat).toContain(
            'CHECK ("reason" IS NULL OR length(btrim("reason")) > 0)'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_ingest_audits_org_received_idx" ON "otlp_trace_ingest_audits" ("organization_id", "received_at")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "otlp_trace_ingest_audits_received_idx" ON "otlp_trace_ingest_audits" ("received_at")'
        )
    })

    it('mirrors every column, check and index in the Drizzle tables', () => {
        expect(spanConfig.name).toBe('otlp_trace_spans')
        expect(spanConfig.columns.map((column) => column.name)).toEqual([
            'id',
            'organization_id',
            'project_id',
            'service_id',
            'deployment_id',
            'environment',
            'service_name',
            'resource_attributes',
            'scope_name',
            'scope_version',
            'trace_id',
            'span_id',
            'parent_span_id',
            'name',
            'kind',
            'started_at',
            'ended_at',
            'status',
            'attributes',
            'events',
            'links',
            'ingested_at',
        ])
        expect(
            spanConfig.indexes.map((index) => index.config.name).sort()
        ).toEqual(
            [
                'otlp_trace_spans_org_trace_span_uidx',
                'otlp_trace_spans_org_trace_started_idx',
                'otlp_trace_spans_org_started_idx',
                'otlp_trace_spans_org_service_started_idx',
                'otlp_trace_spans_org_service_id_started_idx',
                'otlp_trace_spans_org_status_started_idx',
                'otlp_trace_spans_attributes_gin_idx',
                'otlp_trace_spans_resource_attributes_gin_idx',
            ].sort()
        )
        expect(
            spanConfig.indexes.find(
                (index) =>
                    index.config.name === 'otlp_trace_spans_org_trace_span_uidx'
            )?.config.unique
        ).toBe(true)
        expect(spanConfig.checks.map((check) => check.name).sort()).toEqual(
            [
                'otlp_trace_spans_trace_id_check',
                'otlp_trace_spans_span_id_check',
                'otlp_trace_spans_parent_span_id_check',
                'otlp_trace_spans_kind_check',
                'otlp_trace_spans_status_check',
                'otlp_trace_spans_time_window_check',
                'otlp_trace_spans_resource_attributes_object_check',
                'otlp_trace_spans_attributes_object_check',
                'otlp_trace_spans_events_array_check',
                'otlp_trace_spans_links_array_check',
            ].sort()
        )
        expect(
            spanConfig.columns.find(
                (column) => column.name === 'parent_span_id'
            )?.notNull
        ).toBe(false)

        expect(auditConfig.name).toBe('otlp_trace_ingest_audits')
        expect(auditConfig.columns.map((column) => column.name)).toEqual([
            'id',
            'organization_id',
            'project_id',
            'service_id',
            'deployment_id',
            'outcome',
            'reason',
            'span_count',
            'rejected_span_count',
            'received_at',
        ])
        for (const nullable of [
            'organization_id',
            'project_id',
            'service_id',
            'deployment_id',
            'reason',
        ]) {
            expect(
                auditConfig.columns.find((column) => column.name === nullable)
                    ?.notNull
            ).toBe(false)
        }
        expect(
            auditConfig.indexes.map((index) => index.config.name).sort()
        ).toEqual(
            [
                'otlp_trace_ingest_audits_org_received_idx',
                'otlp_trace_ingest_audits_received_idx',
            ].sort()
        )
        expect(auditConfig.checks.map((check) => check.name).sort()).toEqual(
            [
                'otlp_trace_ingest_audits_outcome_check',
                'otlp_trace_ingest_audits_span_count_check',
                'otlp_trace_ingest_audits_rejected_span_count_check',
                'otlp_trace_ingest_audits_reason_check',
            ].sort()
        )

        const span: OtlpTraceSpanInsert = {
            organizationId: 'org',
            projectId: 'prj',
            serviceId: 'svc',
            deploymentId: 'dep',
            environment: 'production',
            serviceName: 'api',
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            name: 'GET /',
            startedAt: new Date(0),
            endedAt: new Date(1),
        }
        const spanRow: OtlpTraceSpanRow | undefined = undefined
        const audit: OtlpTraceIngestAuditInsert = {
            outcome: 'accepted',
            spanCount: 1,
        }
        const auditRow: OtlpTraceIngestAuditRow | undefined = undefined
        const kind: OtlpTraceSpanKind = 'server'
        const status: OtlpTraceSpanStatus = 'ok'
        const outcome: OtlpTraceIngestOutcome = 'partial'
        expect(span.name).toBe('GET /')
        expect(spanRow).toBeUndefined()
        expect(audit.outcome).toBe('accepted')
        expect(auditRow).toBeUndefined()
        expect([kind, status, outcome]).toEqual(['server', 'ok', 'partial'])
    })
})
