import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * H04 F4: self-service CDN purge request/operation ledger with host results,
 * idempotency fingerprint and typed refusal fields.
 */

export type RuntimeAppCdnPurgeKind = 'all' | 'urls' | 'tags' | 'prefix'
export type RuntimeAppCdnPurgeStatus =
    'pending' | 'succeeded' | 'partial' | 'failed' | 'refused'

export const runtimeAppCdnPurgeRequests = pgTable(
    'runtime_app_cdn_purge_requests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        kind: text('kind').$type<RuntimeAppCdnPurgeKind>().notNull(),
        targets: jsonb('targets')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        hosts: jsonb('hosts')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        configIds: jsonb('config_ids')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        status: text('status')
            .$type<RuntimeAppCdnPurgeStatus>()
            .default('pending')
            .notNull(),
        hostResults: jsonb('host_results')
            .$type<Record<string, unknown>[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        idempotencyKey: text('idempotency_key'),
        requestFingerprint: text('request_fingerprint').notNull(),
        requestedBy: text('requested_by'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_cdn_purge_requests_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.workloadId,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index('runtime_app_cdn_purge_requests_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.createdAt
        ),
        index('runtime_app_cdn_purge_requests_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        check(
            'runtime_app_cdn_purge_requests_kind_check',
            sql`${table.kind} IN ('all', 'urls', 'tags', 'prefix')`
        ),
        check(
            'runtime_app_cdn_purge_requests_status_check',
            sql`${table.status} IN ('pending', 'succeeded', 'partial', 'failed', 'refused')`
        ),
        check(
            'runtime_app_cdn_purge_requests_targets_check',
            sql`jsonb_typeof(${table.targets}) = 'array'`
        ),
        check(
            'runtime_app_cdn_purge_requests_hosts_check',
            sql`jsonb_typeof(${table.hosts}) = 'array'`
        ),
        check(
            'runtime_app_cdn_purge_requests_config_ids_check',
            sql`jsonb_typeof(${table.configIds}) = 'array'`
        ),
        check(
            'runtime_app_cdn_purge_requests_host_results_check',
            sql`jsonb_typeof(${table.hostResults}) = 'array'`
        ),
        check(
            'runtime_app_cdn_purge_requests_request_fingerprint_check',
            sql`char_length(${table.requestFingerprint}) BETWEEN 1 AND 256`
        ),
        check(
            'runtime_app_cdn_purge_requests_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

export type RuntimeAppCdnPurgeRequestRow =
    typeof runtimeAppCdnPurgeRequests.$inferSelect
export type RuntimeAppCdnPurgeRequestInsert =
    typeof runtimeAppCdnPurgeRequests.$inferInsert
