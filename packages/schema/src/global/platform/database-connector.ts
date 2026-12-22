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

import { encryptedText } from '../../codecs/codec-registry'

/**
 * External database connectors and their read-only query history (0354, H08).
 *
 * ── SECRETS ───────────────────────────────────────────────────────────────────
 * `passwordSealed` is an `encryptedText` column: the schema codec seals it on the
 * way to Postgres and unseals it on read. No read model selects the column — the
 * connector view projection selects `password_sealed IS NOT NULL` as a boolean
 * `hasSecret`, so list/get/update answers never carry the value. The one internal
 * credential reader is what the driver port receives, and every error it produces
 * is sanitized before an answer or history row is written.
 *
 * ── TENANT AND PROJECT SCOPE ──────────────────────────────────────────────────
 * `organization_id` is plain text (the same tenant key every platform table uses)
 * and every repository query filters on it. `project_id` is an optional soft
 * reference with no FK: projects live in another service's schema, and deleting a
 * project must not cascade a connector with sealed credentials and query history.
 * Name uniqueness is per organization.
 *
 * ── TEST STATUS IS HONEST ─────────────────────────────────────────────────────
 * A connector starts `untested`; only a real driver `SELECT 1` moves it to `ok`
 * or `failed`. `last_test_result` mirrors status and the reason is bounded and
 * credential-free (a CHECK keeps the column pair coherent).
 *
 * ── QUERY HISTORY IS AUDIT EVIDENCE ───────────────────────────────────────────
 * Every attempt — including refused unsafe SQL and driver failures — appends one
 * `database_connector_queries` row carrying the bounded redacted SQL (literals and
 * comments removed before storage), row count, duration, status and a credential-
 * free error. Rows cascade with their connector.
 */
export type DatabaseConnectorDialect = 'postgres' | 'mysql' | 'sqlite'
export type DatabaseConnectorSslMode =
    'disable' | 'prefer' | 'require' | 'verify-ca' | 'verify-full'
export type DatabaseConnectorStatus = 'untested' | 'ok' | 'failed'
export type DatabaseConnectorTestResult = 'ok' | 'failed'
export type DatabaseConnectorQueryStatus = 'ok' | 'refused' | 'failed' | 'error'

export const databaseConnectors = pgTable(
    'database_connectors',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary; plain text, no cross-service FK. */
        organizationId: text('organization_id').notNull(),
        /** Optional project scope; deliberately a soft reference. */
        projectId: uuid('project_id'),
        name: text('name').notNull(),
        dialect: text('dialect').$type<DatabaseConnectorDialect>().notNull(),
        host: text('host'),
        port: integer('port'),
        database: text('database').notNull(),
        username: text('username'),
        sslMode: text('ssl_mode')
            .$type<DatabaseConnectorSslMode>()
            .notNull()
            .default('prefer'),
        options: jsonb('options')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        /** Write-only sealed credential. Never selected by a read model. */
        passwordSealed: encryptedText('password_sealed'),
        status: text('status')
            .$type<DatabaseConnectorStatus>()
            .notNull()
            .default('untested'),
        lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
        lastTestResult:
            text('last_test_result').$type<DatabaseConnectorTestResult>(),
        /** Bounded, credential-free reason for the last failed test. */
        lastTestReason: text('last_test_reason'),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        /** Optimistic concurrency: every update names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('database_connectors_org_name_uidx').on(
            table.organizationId,
            table.name
        ),
        index('database_connectors_org_project_idx').on(
            table.organizationId,
            table.projectId
        ),
        index('database_connectors_org_dialect_status_idx').on(
            table.organizationId,
            table.dialect,
            table.status
        ),
        check(
            'database_connectors_dialect_check',
            sql`${table.dialect} IN ('postgres', 'mysql', 'sqlite')`
        ),
        check(
            'database_connectors_ssl_mode_check',
            sql`${table.sslMode} IN ('disable', 'prefer', 'require', 'verify-ca', 'verify-full')`
        ),
        check(
            'database_connectors_status_check',
            sql`${table.status} IN ('untested', 'ok', 'failed')`
        ),
        check(
            'database_connectors_last_test_result_check',
            sql`${table.lastTestResult} IS NULL OR ${table.lastTestResult} IN ('ok', 'failed')`
        ),
        check(
            'database_connectors_status_result_check',
            sql`(
                (${table.status} = 'untested' AND ${table.lastTestResult} IS NULL)
                OR (${table.status} = 'ok' AND ${table.lastTestResult} = 'ok')
                OR (${table.status} = 'failed' AND ${table.lastTestResult} = 'failed')
            )`
        ),
        check(
            'database_connectors_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 120`
        ),
        check(
            'database_connectors_database_check',
            sql`char_length(${table.database}) BETWEEN 1 AND 1024`
        ),
        check(
            'database_connectors_port_check',
            sql`${table.port} IS NULL OR (${table.port} BETWEEN 1 AND 65535)`
        ),
        check(
            'database_connectors_options_object_check',
            sql`jsonb_typeof(${table.options}) = 'object'`
        ),
        check(
            'database_connectors_last_test_reason_check',
            sql`${table.lastTestReason} IS NULL OR char_length(${table.lastTestReason}) <= 1024`
        ),
        check(
            'database_connectors_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const databaseConnectorQueries = pgTable(
    'database_connector_queries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        connectorId: uuid('connector_id')
            .notNull()
            .references(() => databaseConnectors.id, { onDelete: 'cascade' }),
        organizationId: text('organization_id').notNull(),
        actorId: text('actor_id').notNull(),
        /** Bounded and redacted before insert; never the raw query with literals. */
        sqlText: text('sql_text').notNull(),
        rowCount: integer('row_count'),
        durationMs: integer('duration_ms').notNull().default(0),
        status: text('status').$type<DatabaseConnectorQueryStatus>().notNull(),
        /** Bounded, credential-free failure/refusal sentence. */
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('database_connector_queries_connector_created_idx').on(
            table.connectorId,
            table.createdAt.desc()
        ),
        index('database_connector_queries_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        check(
            'database_connector_queries_status_check',
            sql`${table.status} IN ('ok', 'refused', 'failed', 'error')`
        ),
        check(
            'database_connector_queries_row_count_check',
            sql`${table.rowCount} IS NULL OR ${table.rowCount} >= 0`
        ),
        check(
            'database_connector_queries_duration_ms_check',
            sql`${table.durationMs} >= 0`
        ),
        check(
            'database_connector_queries_sql_text_check',
            sql`char_length(${table.sqlText}) <= 4096`
        ),
        check(
            'database_connector_queries_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 1024`
        ),
        check(
            'database_connector_queries_actor_id_check',
            sql`char_length(${table.actorId}) BETWEEN 1 AND 200`
        ),
    ]
)

export type DatabaseConnectorRow = typeof databaseConnectors.$inferSelect
export type DatabaseConnectorInsert = typeof databaseConnectors.$inferInsert
export type DatabaseConnectorQueryRow =
    typeof databaseConnectorQueries.$inferSelect
export type DatabaseConnectorQueryInsert =
    typeof databaseConnectorQueries.$inferInsert
