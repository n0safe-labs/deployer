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
 * H04 F2: per-workload hostname request/verification ledger and route
 * application state. Verification tokens are public DNS TXT challenge values,
 * not secrets.
 */

export type RuntimeAppHostnameStatus =
    | 'pending_verification'
    | 'verified'
    | 'verified_unrouted'
    | 'failed'
    | 'refused'
    | 'removed'
export type RuntimeAppHostnameRouteStatus =
    'unrouted' | 'routing_refused' | 'routed' | 'removed'
export type RuntimeAppHostnameScheme = 'https' | 'http'
export type RuntimeAppHostnameVerificationMethod = 'txt_record'

export const runtimeAppHostnames = pgTable(
    'runtime_app_hostnames',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        host: text('host').notNull(),
        pathPrefix: text('path_prefix').default('/').notNull(),
        scheme: text('scheme')
            .$type<RuntimeAppHostnameScheme>()
            .default('https')
            .notNull(),
        status: text('status')
            .$type<RuntimeAppHostnameStatus>()
            .default('pending_verification')
            .notNull(),
        verificationToken: text('verification_token').notNull(),
        verificationMethod: text('verification_method')
            .$type<RuntimeAppHostnameVerificationMethod>()
            .default('txt_record')
            .notNull(),
        verificationRecordName: text('verification_record_name').notNull(),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        routeStatus: text('route_status')
            .$type<RuntimeAppHostnameRouteStatus>()
            .default('unrouted')
            .notNull(),
        routeProvider: text('route_provider'),
        routeRef: text('route_ref'),
        routeRefusalCode: text('route_refusal_code'),
        routeDependency: text('route_dependency'),
        routeManualPath: text('route_manual_path'),
        routeAppliedAt: timestamp('route_applied_at', { withTimezone: true }),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_hostnames_active_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.workloadId,
                table.host,
                table.pathPrefix
            )
            .where(sql`${table.status} <> 'removed'`),
        index('runtime_app_hostnames_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.status
        ),
        index('runtime_app_hostnames_host_idx').on(table.host),
        index('runtime_app_hostnames_pending_idx').on(
            table.status,
            table.lastCheckedAt
        ),
        check(
            'runtime_app_hostnames_status_check',
            sql`${table.status} IN ('pending_verification', 'verified', 'verified_unrouted', 'failed', 'refused', 'removed')`
        ),
        check(
            'runtime_app_hostnames_route_status_check',
            sql`${table.routeStatus} IN ('unrouted', 'routing_refused', 'routed', 'removed')`
        ),
        check(
            'runtime_app_hostnames_scheme_check',
            sql`${table.scheme} IN ('https', 'http')`
        ),
        check(
            'runtime_app_hostnames_host_check',
            sql`char_length(${table.host}) BETWEEN 1 AND 253 AND ${table.host} = lower(${table.host})`
        ),
        check(
            'runtime_app_hostnames_path_prefix_check',
            sql`char_length(${table.pathPrefix}) >= 1 AND left(${table.pathPrefix}, 1) = '/'`
        ),
        check(
            'runtime_app_hostnames_verification_method_check',
            sql`${table.verificationMethod} IN ('txt_record')`
        ),
        check(
            'runtime_app_hostnames_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
        check(
            'runtime_app_hostnames_status_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'runtime_app_hostnames_route_status_refusal_check',
            sql`${table.routeStatus} <> 'routing_refused' OR ${table.routeRefusalCode} IS NOT NULL`
        ),
    ]
)

export type RuntimeAppHostnameRow = typeof runtimeAppHostnames.$inferSelect
export type RuntimeAppHostnameInsert = typeof runtimeAppHostnames.$inferInsert
