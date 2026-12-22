import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Audit SIEM sinks, delivery checkpoints and the append-only attempt ledger
 * (0363, H10 feature 1).
 *
 * ── SECRETS ───────────────────────────────────────────────────────────────────
 * `credentialSealed` is an `encryptedText` column: the codec seals it on the
 * way to Postgres and opens it only for the internal credential read. List/get
 * projections never select the column; they expose `hasCredential` derived in
 * SQL. Endpoint validation refuses URL userinfo, query strings and fragments,
 * so an endpoint can never smuggle a token into a read model, error or audit
 * row.
 *
 * ── SCOPE AND TENANT SAFETY ───────────────────────────────────────────────────
 * `organization_id = NULL` is a platform-scoped sink and only a superAdmin may
 * create, edit or delete one. A non-null organization scopes the sink to that
 * tenant: platform-audit events are attributed to the organization only through
 * a persisted project/service ownership row, and auth-audit events only through
 * an explicit `detail.organizationId`; events with no provable attribution are
 * never delivered to an org-scoped sink.
 *
 * ── ORDERED AT-LEAST-ONCE DELIVERY ───────────────────────────────────────────
 * `audit_siem_checkpoints` holds one cursor per `(sink_id, source)`. A worker
 * lease protects a row while it sends a bounded batch; the cursor advances only
 * after the transport acknowledges the whole batch. `audit_siem_deliveries` is
 * the append-only attempt ledger (one row per attempt, with a deterministic
 * batch key and attempt number), and cascades with the sink on delete — the
 * platform audit trail keeps the delete record.
 */
export type AuditSiemSource = 'platform_audit' | 'auth_audit'
export type AuditSiemKind = 'webhook' | 'splunk_hec' | 'syslog_tcp'
export type AuditSiemTestStatus = 'ok' | 'failed'
export type AuditSiemAttemptStatus = 'delivered' | 'failed'
export type AuditSiemConfig = {
    /** Only meaningful for `syslog_tcp`; false everywhere else. */
    readonly tls?: boolean
}

export const auditSiemSinks = pgTable(
    'audit_siem_sinks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Null is a platform-wide sink; only a superAdmin may mutate it. */
        organizationId: text('organization_id'),
        name: text('name').notNull(),
        kind: text('kind').$type<AuditSiemKind>().notNull(),
        /** Validated URL (webhook/HEC) or `host:port` (syslog); never userinfo/query. */
        endpoint: text('endpoint').notNull(),
        config: jsonb('config').$type<AuditSiemConfig>().notNull().default({}),
        sources: jsonb('sources')
            .$type<AuditSiemSource[]>()
            .notNull()
            .default(['platform_audit']),
        actionPrefixes: jsonb('action_prefixes')
            .$type<string[]>()
            .notNull()
            .default([]),
        resourceTypePrefixes: jsonb('resource_type_prefixes')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** Write-only sealed signing secret (webhook) or HEC token. */
        credentialSealed: encryptedText('credential_sealed'),
        enabled: boolean('enabled').notNull().default(true),
        retryMaxAttempts: integer('retry_max_attempts').notNull().default(5),
        retryBackoffBaseMs: integer('retry_backoff_base_ms')
            .notNull()
            .default(1000),
        retryBackoffMaxMs: integer('retry_backoff_max_ms')
            .notNull()
            .default(60000),
        retryTimeoutMs: integer('retry_timeout_ms').notNull().default(10000),
        batchSize: integer('batch_size').notNull().default(100),
        lastTestAt: timestamp('last_test_at', { withTimezone: true }),
        lastTestStatus: text('last_test_status').$type<AuditSiemTestStatus>(),
        /** Bounded, credential-free failure sentence. */
        lastTestError: text('last_test_error'),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('audit_siem_sinks_scope_name_uidx').on(
            sql`COALESCE(${table.organizationId}, '')`,
            table.name
        ),
        index('audit_siem_sinks_org_enabled_idx').on(
            table.organizationId,
            table.enabled
        ),
        check(
            'audit_siem_sinks_name_check',
            sql`length(btrim(${table.name})) BETWEEN 1 AND 200`
        ),
        check(
            'audit_siem_sinks_kind_check',
            sql`${table.kind} IN ('webhook', 'splunk_hec', 'syslog_tcp')`
        ),
        check(
            'audit_siem_sinks_endpoint_check',
            sql`length(btrim(${table.endpoint})) BETWEEN 1 AND 2048`
        ),
        check(
            'audit_siem_sinks_config_check',
            sql`jsonb_typeof(${table.config}) = 'object' AND octet_length(${table.config}::text) <= 4096`
        ),
        check(
            'audit_siem_sinks_sources_check',
            sql`jsonb_typeof(${table.sources}) = 'array' AND jsonb_array_length(${table.sources}) BETWEEN 1 AND 2`
        ),
        check(
            'audit_siem_sinks_action_prefixes_check',
            sql`jsonb_typeof(${table.actionPrefixes}) = 'array' AND jsonb_array_length(${table.actionPrefixes}) <= 32`
        ),
        check(
            'audit_siem_sinks_resource_prefixes_check',
            sql`jsonb_typeof(${table.resourceTypePrefixes}) = 'array' AND jsonb_array_length(${table.resourceTypePrefixes}) <= 32`
        ),
        check(
            'audit_siem_sinks_retry_check',
            sql`${table.retryMaxAttempts} BETWEEN 1 AND 20 AND ${table.retryBackoffBaseMs} BETWEEN 100 AND 600000 AND ${table.retryBackoffMaxMs} BETWEEN 100 AND 3600000 AND ${table.retryBackoffMaxMs} >= ${table.retryBackoffBaseMs} AND ${table.retryTimeoutMs} BETWEEN 1000 AND 30000`
        ),
        check(
            'audit_siem_sinks_batch_size_check',
            sql`${table.batchSize} BETWEEN 1 AND 500`
        ),
        check(
            'audit_siem_sinks_test_status_check',
            sql`${table.lastTestStatus} IS NULL OR ${table.lastTestStatus} IN ('ok', 'failed')`
        ),
        check(
            'audit_siem_sinks_test_coherence_check',
            sql`(
                (${table.lastTestStatus} IS NULL AND ${table.lastTestAt} IS NULL AND ${table.lastTestError} IS NULL)
                OR (${table.lastTestStatus} = 'ok' AND ${table.lastTestAt} IS NOT NULL AND ${table.lastTestError} IS NULL)
                OR (${table.lastTestStatus} = 'failed' AND ${table.lastTestAt} IS NOT NULL AND ${table.lastTestError} IS NOT NULL)
            )`
        ),
        check(
            'audit_siem_sinks_last_test_error_check',
            sql`${table.lastTestError} IS NULL OR char_length(${table.lastTestError}) <= 1024`
        ),
        check(
            'audit_siem_sinks_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const auditSiemCheckpoints = pgTable(
    'audit_siem_checkpoints',
    {
        sinkId: uuid('sink_id')
            .notNull()
            .references(() => auditSiemSinks.id, { onDelete: 'cascade' }),
        source: text('source').$type<AuditSiemSource>().notNull(),
        /** Last processed event id in the source table; 0 starts at the beginning. */
        lastDeliveredId: bigint('last_delivered_id', { mode: 'number' })
            .notNull()
            .default(0),
        lastDeliveredAt: timestamp('last_delivered_at', { withTimezone: true }),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        consecutiveFailures: integer('consecutive_failures')
            .notNull()
            .default(0),
        lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
        lastAttemptStatus: text(
            'last_attempt_status'
        ).$type<AuditSiemAttemptStatus>(),
        lastHttpStatus: integer('last_http_status'),
        /** Bounded, credential-free last error. */
        lastError: text('last_error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        primaryKey({
            columns: [table.sinkId, table.source],
            name: 'audit_siem_checkpoints_pkey',
        }),
        index('audit_siem_checkpoints_due_idx').on(
            table.nextAttemptAt,
            table.sinkId,
            table.source
        ),
        check(
            'audit_siem_checkpoints_source_check',
            sql`${table.source} IN ('platform_audit', 'auth_audit')`
        ),
        check(
            'audit_siem_checkpoints_cursor_check',
            sql`${table.lastDeliveredId} >= 0`
        ),
        check(
            'audit_siem_checkpoints_failures_check',
            sql`${table.consecutiveFailures} >= 0`
        ),
        check(
            'audit_siem_checkpoints_lease_check',
            sql`(
                (${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL)
                OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)
            )`
        ),
        check(
            'audit_siem_checkpoints_attempt_status_check',
            sql`${table.lastAttemptStatus} IS NULL OR ${table.lastAttemptStatus} IN ('delivered', 'failed')`
        ),
        check(
            'audit_siem_checkpoints_http_status_check',
            sql`${table.lastHttpStatus} IS NULL OR ${table.lastHttpStatus} BETWEEN 100 AND 599`
        ),
        check(
            'audit_siem_checkpoints_last_error_check',
            sql`${table.lastError} IS NULL OR char_length(${table.lastError}) <= 1024`
        ),
    ]
)

export const auditSiemDeliveries = pgTable(
    'audit_siem_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        sinkId: uuid('sink_id')
            .notNull()
            .references(() => auditSiemSinks.id, { onDelete: 'cascade' }),
        source: text('source').$type<AuditSiemSource>().notNull(),
        /** Deterministic batch idempotency key, stable across retries. */
        batchKey: text('batch_key').notNull(),
        firstEventId: bigint('first_event_id', { mode: 'number' }).notNull(),
        lastEventId: bigint('last_event_id', { mode: 'number' }).notNull(),
        eventCount: integer('event_count').notNull(),
        attempt: integer('attempt').notNull(),
        status: text('status').$type<AuditSiemAttemptStatus>().notNull(),
        httpStatus: integer('http_status'),
        /** Bounded, credential-free failure sentence; null for delivered. */
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('audit_siem_deliveries_batch_attempt_uidx').on(
            table.sinkId,
            table.source,
            table.batchKey,
            table.attempt
        ),
        index('audit_siem_deliveries_sink_started_idx').on(
            table.sinkId,
            table.startedAt.desc()
        ),
        index('audit_siem_deliveries_sink_source_created_idx').on(
            table.sinkId,
            table.source,
            table.createdAt.desc()
        ),
        check(
            'audit_siem_deliveries_source_check',
            sql`${table.source} IN ('platform_audit', 'auth_audit')`
        ),
        check(
            'audit_siem_deliveries_batch_key_check',
            sql`char_length(${table.batchKey}) BETWEEN 1 AND 200`
        ),
        check(
            'audit_siem_deliveries_range_check',
            sql`${table.firstEventId} >= 0 AND ${table.lastEventId} >= ${table.firstEventId}`
        ),
        check(
            'audit_siem_deliveries_event_count_check',
            sql`${table.eventCount} BETWEEN 1 AND 500`
        ),
        check(
            'audit_siem_deliveries_attempt_check',
            sql`${table.attempt} >= 1`
        ),
        check(
            'audit_siem_deliveries_status_check',
            sql`${table.status} IN ('delivered', 'failed')`
        ),
        check(
            'audit_siem_deliveries_http_status_check',
            sql`${table.httpStatus} IS NULL OR ${table.httpStatus} BETWEEN 100 AND 599`
        ),
        check(
            'audit_siem_deliveries_status_coherence_check',
            sql`(
                (${table.status} = 'delivered' AND ${table.deliveredAt} IS NOT NULL AND ${table.error} IS NULL)
                OR (${table.status} = 'failed' AND ${table.deliveredAt} IS NULL AND ${table.error} IS NOT NULL)
            )`
        ),
        check(
            'audit_siem_deliveries_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 1024`
        ),
    ]
)

export type AuditSiemSinkRow = typeof auditSiemSinks.$inferSelect
export type AuditSiemSinkInsert = typeof auditSiemSinks.$inferInsert
export type AuditSiemCheckpointRow = typeof auditSiemCheckpoints.$inferSelect
export type AuditSiemCheckpointInsert = typeof auditSiemCheckpoints.$inferInsert
export type AuditSiemDeliveryRow = typeof auditSiemDeliveries.$inferSelect
export type AuditSiemDeliveryInsert = typeof auditSiemDeliveries.$inferInsert
