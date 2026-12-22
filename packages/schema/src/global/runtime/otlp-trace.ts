import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/** OTLP span kind vocabulary; anything unrecognised is stored as `unknown`. */
export type OtlpTraceSpanKind =
    'internal' | 'server' | 'client' | 'producer' | 'consumer' | 'unknown'

/** OTLP status vocabulary. */
export type OtlpTraceSpanStatus = 'ok' | 'error' | 'unset'

/** Outcomes persisted on the ingest audit trail. */
export type OtlpTraceIngestOutcome =
    'accepted' | 'partial' | 'rejected' | 'auth_refused' | 'unavailable'

/**
 * Persisted native OTLP trace spans (H08 feature 1).
 *
 * Tenant context (`organization_id`, `project_id`, `service_id`,
 * `deployment_id`, `environment`) is derived from the verified workload
 * assertion at ingest time, never from the OTLP payload. Resource/scope/span
 * payloads are stored separately so the explorer can merge display attributes
 * without losing provenance.
 *
 * A replay is idempotent: the unique index dedupes `(organization_id, trace_id,
 * span_id)` so a collector retry cannot create a second waterfal row. The
 * timestamp columns are timestamptz; the runtime parser converts OTLP
 * nanoseconds to milliseconds before insert.
 */
export const otlpTraceSpans = pgTable(
    'otlp_trace_spans',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: text('project_id').notNull(),
        serviceId: text('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment').notNull(),
        serviceName: text('service_name').notNull(),
        resourceAttributes: jsonb('resource_attributes')
            .$type<Record<string, string>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        scopeName: text('scope_name'),
        scopeVersion: text('scope_version'),
        traceId: text('trace_id').notNull(),
        spanId: text('span_id').notNull(),
        parentSpanId: text('parent_span_id'),
        name: text('name').notNull(),
        kind: text('kind')
            .$type<OtlpTraceSpanKind>()
            .notNull()
            .default('unknown'),
        startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
        endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
        status: text('status')
            .$type<OtlpTraceSpanStatus>()
            .notNull()
            .default('unset'),
        attributes: jsonb('attributes')
            .$type<Record<string, string>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        events: jsonb('events')
            .$type<unknown[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        links: jsonb('links')
            .$type<unknown[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        ingestedAt: timestamp('ingested_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('otlp_trace_spans_org_trace_span_uidx').on(
            table.organizationId,
            table.traceId,
            table.spanId
        ),
        index('otlp_trace_spans_org_trace_started_idx').on(
            table.organizationId,
            table.traceId,
            table.startedAt
        ),
        index('otlp_trace_spans_org_started_idx').on(
            table.organizationId,
            table.startedAt
        ),
        index('otlp_trace_spans_org_service_started_idx').on(
            table.organizationId,
            table.serviceName,
            table.startedAt
        ),
        index('otlp_trace_spans_org_service_id_started_idx').on(
            table.organizationId,
            table.serviceId,
            table.startedAt
        ),
        index('otlp_trace_spans_org_status_started_idx').on(
            table.organizationId,
            table.status,
            table.startedAt
        ),
        index('otlp_trace_spans_attributes_gin_idx').using(
            'gin',
            table.attributes
        ),
        index('otlp_trace_spans_resource_attributes_gin_idx').using(
            'gin',
            table.resourceAttributes
        ),
        check(
            'otlp_trace_spans_trace_id_check',
            sql`${table.traceId} ~ '^[0-9a-f]{32}$'`
        ),
        check(
            'otlp_trace_spans_span_id_check',
            sql`${table.spanId} ~ '^[0-9a-f]{16}$'`
        ),
        check(
            'otlp_trace_spans_parent_span_id_check',
            sql`${table.parentSpanId} IS NULL OR ${table.parentSpanId} ~ '^[0-9a-f]{16}$'`
        ),
        check(
            'otlp_trace_spans_kind_check',
            sql`${table.kind} IN ('internal', 'server', 'client', 'producer', 'consumer', 'unknown')`
        ),
        check(
            'otlp_trace_spans_status_check',
            sql`${table.status} IN ('ok', 'error', 'unset')`
        ),
        check(
            'otlp_trace_spans_time_window_check',
            sql`${table.endedAt} >= ${table.startedAt}`
        ),
        check(
            'otlp_trace_spans_resource_attributes_object_check',
            sql`jsonb_typeof(${table.resourceAttributes}) = 'object'`
        ),
        check(
            'otlp_trace_spans_attributes_object_check',
            sql`jsonb_typeof(${table.attributes}) = 'object'`
        ),
        check(
            'otlp_trace_spans_events_array_check',
            sql`jsonb_typeof(${table.events}) = 'array'`
        ),
        check(
            'otlp_trace_spans_links_array_check',
            sql`jsonb_typeof(${table.links}) = 'array'`
        ),
    ]
)

/**
 * Ingest attempt audit trail: accepted, partial, rejected, auth-refused and
 * store-unavailable attempts. No headers, assertions or secrets are stored;
 * tenant columns are null when authentication did not succeed.
 */
export const otlpTraceIngestAudits = pgTable(
    'otlp_trace_ingest_audits',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id'),
        projectId: text('project_id'),
        serviceId: text('service_id'),
        deploymentId: text('deployment_id'),
        outcome: text('outcome').$type<OtlpTraceIngestOutcome>().notNull(),
        reason: text('reason'),
        spanCount: integer('span_count').notNull().default(0),
        rejectedSpanCount: integer('rejected_span_count').notNull().default(0),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('otlp_trace_ingest_audits_org_received_idx').on(
            table.organizationId,
            table.receivedAt
        ),
        index('otlp_trace_ingest_audits_received_idx').on(table.receivedAt),
        check(
            'otlp_trace_ingest_audits_outcome_check',
            sql`${table.outcome} IN ('accepted', 'partial', 'rejected', 'auth_refused', 'unavailable')`
        ),
        check(
            'otlp_trace_ingest_audits_span_count_check',
            sql`${table.spanCount} >= 0`
        ),
        check(
            'otlp_trace_ingest_audits_rejected_span_count_check',
            sql`${table.rejectedSpanCount} >= 0`
        ),
        check(
            'otlp_trace_ingest_audits_reason_check',
            sql`${table.reason} IS NULL OR length(btrim(${table.reason})) > 0`
        ),
    ]
)

export type OtlpTraceSpanRow = typeof otlpTraceSpans.$inferSelect
export type OtlpTraceSpanInsert = typeof otlpTraceSpans.$inferInsert
export type OtlpTraceIngestAuditRow = typeof otlpTraceIngestAudits.$inferSelect
export type OtlpTraceIngestAuditInsert =
    typeof otlpTraceIngestAudits.$inferInsert
