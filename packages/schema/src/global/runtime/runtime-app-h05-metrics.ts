import { sql } from 'drizzle-orm'
import {
    boolean,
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

/**
 * H05: app metric emit idempotency ledger and per-service scrape-config
 * self-service. `runtime_app_scrape_configs.auth_secret_ref` is a reference
 * only — never a secret value; no plaintext secret columns exist here.
 */
export const runtimeAppMetricEmitRequests = pgTable(
    'runtime_app_metric_emit_requests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id'),
        workloadId: text('workload_id'),
        idempotencyKey: text('idempotency_key'),
        fingerprint: text('fingerprint').notNull(),
        requestHash: text('request_hash').notNull(),
        response: jsonb('response').$type<Record<string, unknown> | null>(),
        pointCount: integer('point_count').default(0).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
    },
    (table) => [
        uniqueIndex('runtime_app_metric_emit_requests_idempotency_uidx')
            .on(table.organizationId, table.serviceId, table.idempotencyKey)
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index('runtime_app_metric_emit_requests_fingerprint_idx').on(
            table.organizationId,
            table.serviceId,
            table.fingerprint
        ),
        index('runtime_app_metric_emit_requests_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.createdAt
        ),
        check(
            'runtime_app_metric_emit_requests_point_count_check',
            sql`${table.pointCount} BETWEEN 0 AND 500`
        ),
        check(
            'runtime_app_metric_emit_requests_request_hash_check',
            sql`char_length(${table.requestHash}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_metric_emit_requests_fingerprint_check',
            sql`char_length(${table.fingerprint}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_metric_emit_requests_response_check',
            sql`${table.response} IS NULL OR jsonb_typeof(${table.response}) = 'object'`
        ),
    ]
)

export const runtimeAppScrapeConfigs = pgTable(
    'runtime_app_scrape_configs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id'),
        enabled: boolean('enabled').default(false).notNull(),
        path: text('path').default('/metrics').notNull(),
        port: integer('port').notNull(),
        scheme: text('scheme').default('http').notNull(),
        intervalSeconds: integer('interval_seconds').notNull(),
        timeoutMs: integer('timeout_ms').notNull(),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        authSecretRef: text('auth_secret_ref'),
        version: integer('version').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_scrape_configs_scope_uidx').on(
            table.organizationId,
            table.serviceId
        ),
        index('runtime_app_scrape_configs_scope_updated_idx').on(
            table.organizationId,
            table.serviceId,
            table.updatedAt
        ),
        check(
            'runtime_app_scrape_configs_scheme_check',
            sql`${table.scheme} IN ('http', 'https')`
        ),
        check(
            'runtime_app_scrape_configs_path_check',
            sql`left(${table.path}, 1) = '/' AND char_length(${table.path}) BETWEEN 1 AND 512 AND position('..' in ${table.path}) = 0 AND position('?' in ${table.path}) = 0 AND position('#' in ${table.path}) = 0`
        ),
        check(
            'runtime_app_scrape_configs_port_check',
            sql`${table.port} BETWEEN 1 AND 65535`
        ),
        check(
            'runtime_app_scrape_configs_interval_seconds_check',
            sql`${table.intervalSeconds} BETWEEN 1 AND 3600`
        ),
        check(
            'runtime_app_scrape_configs_timeout_ms_check',
            sql`${table.timeoutMs} BETWEEN 100 AND 60000`
        ),
        check(
            'runtime_app_scrape_configs_labels_check',
            sql`jsonb_typeof(${table.labels}) = 'object'`
        ),
        check(
            'runtime_app_scrape_configs_version_check',
            sql`${table.version} >= 1`
        ),
        check(
            'runtime_app_scrape_configs_auth_secret_ref_check',
            sql`${table.authSecretRef} IS NULL OR char_length(${table.authSecretRef}) BETWEEN 1 AND 512`
        ),
    ]
)

export type RuntimeAppMetricEmitRequestRow =
    typeof runtimeAppMetricEmitRequests.$inferSelect
export type RuntimeAppMetricEmitRequestInsert =
    typeof runtimeAppMetricEmitRequests.$inferInsert
export type RuntimeAppScrapeConfigRow =
    typeof runtimeAppScrapeConfigs.$inferSelect
export type RuntimeAppScrapeConfigInsert =
    typeof runtimeAppScrapeConfigs.$inferInsert
