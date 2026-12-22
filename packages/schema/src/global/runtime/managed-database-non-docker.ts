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

/**
 * H03: non-Docker (Kubernetes/Nomad) managed database runtime resource
 * mappings and operation idempotency/audit ledger. No credentials, kubeconfig,
 * tokens or connection strings are stored here.
 *
 * The SQL migration enforces the `managed_databases(id)` foreign key with
 * cascade delete; the mirror keeps the scope column plain uuid so schema
 * modules can be imported without pulling the deployment/auth package graph.
 */

export type ManagedDatabaseRuntimeProvider = 'kubernetes' | 'nomad'
export type ManagedDatabaseRuntimeResourceStatus =
    | 'pending'
    | 'provisioning'
    | 'active'
    | 'failed'
    | 'deleted'
    | 'refused'
    | 'unknown'
export type ManagedDatabaseRuntimeOperationKind =
    'provision' | 'update' | 'delete' | 'reconcile' | 'status'
export type ManagedDatabaseRuntimeOperationStatus =
    'pending' | 'running' | 'succeeded' | 'failed' | 'refused'

export const managedDatabaseRuntimeResources = pgTable(
    'managed_database_runtime_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        managedDatabaseId: uuid('managed_database_id').notNull(),
        provider: text('provider')
            .$type<ManagedDatabaseRuntimeProvider>()
            .notNull(),
        status: text('status')
            .$type<ManagedDatabaseRuntimeResourceStatus>()
            .default('pending')
            .notNull(),
        clusterId: text('cluster_id'),
        namespace: text('namespace'),
        externalName: text('external_name').notNull(),
        externalUid: text('external_uid'),
        externalGeneration: integer('external_generation'),
        externalVolumeName: text('external_volume_name'),
        specHash: text('spec_hash'),
        revision: integer('revision').default(1).notNull(),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        lastOperationId: uuid('last_operation_id'),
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
        uniqueIndex('managed_database_runtime_resources_db_provider_uidx').on(
            table.managedDatabaseId,
            table.provider
        ),
        check(
            'managed_database_runtime_resources_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'managed_database_runtime_resources_status_check',
            sql`${table.status} IN ('pending', 'provisioning', 'active', 'failed', 'deleted', 'refused', 'unknown')`
        ),
        check(
            'managed_database_runtime_resources_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'managed_database_runtime_resources_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
    ]
)

export const managedDatabaseRuntimeOperations = pgTable(
    'managed_database_runtime_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        managedDatabaseId: uuid('managed_database_id').notNull(),
        provider: text('provider')
            .$type<ManagedDatabaseRuntimeProvider>()
            .notNull(),
        operation: text('operation')
            .$type<ManagedDatabaseRuntimeOperationKind>()
            .notNull(),
        status: text('status')
            .$type<ManagedDatabaseRuntimeOperationStatus>()
            .default('pending')
            .notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        requestHash: text('request_hash').notNull(),
        externalName: text('external_name'),
        externalUid: text('external_uid'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        result: jsonb('result')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('managed_database_runtime_operations_idempotency_uidx').on(
            table.organizationId,
            table.managedDatabaseId,
            table.provider,
            table.idempotencyKey
        ),
        index('managed_database_runtime_operations_db_started_idx').on(
            table.managedDatabaseId,
            table.startedAt
        ),
        check(
            'managed_database_runtime_operations_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'managed_database_runtime_operations_operation_check',
            sql`${table.operation} IN ('provision', 'update', 'delete', 'reconcile', 'status')`
        ),
        check(
            'managed_database_runtime_operations_status_check',
            sql`${table.status} IN ('pending', 'running', 'succeeded', 'failed', 'refused')`
        ),
        check(
            'managed_database_runtime_operations_result_check',
            sql`jsonb_typeof(${table.result}) = 'object'`
        ),
    ]
)

export type ManagedDatabaseRuntimeResourceRow =
    typeof managedDatabaseRuntimeResources.$inferSelect
export type ManagedDatabaseRuntimeResourceInsert =
    typeof managedDatabaseRuntimeResources.$inferInsert
export type ManagedDatabaseRuntimeOperationRow =
    typeof managedDatabaseRuntimeOperations.$inferSelect
export type ManagedDatabaseRuntimeOperationInsert =
    typeof managedDatabaseRuntimeOperations.$inferInsert
