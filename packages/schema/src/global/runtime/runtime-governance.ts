import { sql } from 'drizzle-orm'
import {
    bigint,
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

import { projects } from '../project/deployment'

/** Which target a runtime quota policy applies to. */
export type RuntimeQuotaPolicyScopeKind =
    'organization' | 'project' | 'environment' | 'service' | 'workload'

/** The limit shape stored in `runtime_quota_policies.limits` (same as RuntimeQuotaConfig). */
export type RuntimeQuotaPolicyLimits = {
    readonly requestWindowMs: number
    readonly requestMax: number
    readonly mutationWindowMs: number
    readonly mutationMax: number
    readonly maxConcurrency: number
    readonly maxStreams: number
    readonly leaseRetryAfterMs: number
}

export const runtimeQuotaPolicies = pgTable(
    'runtime_quota_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        scopeKind: text('scope_kind')
            .$type<RuntimeQuotaPolicyScopeKind>()
            .notNull(),
        scopeRef: text('scope_ref').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        environmentId: text('environment_id'),
        serviceId: text('service_id'),
        workloadId: text('workload_id'),
        limits: jsonb('limits').$type<RuntimeQuotaPolicyLimits>().notNull(),
        enabled: boolean('enabled').notNull().default(true),
        revision: integer('revision').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_quota_policies_active_scope_uidx')
            .on(
                table.organizationId,
                table.scopeKind,
                sql`coalesce(${table.projectId}::text, '')`,
                sql`coalesce(${table.environmentId}, '')`,
                sql`coalesce(${table.serviceId}, '')`,
                sql`coalesce(${table.workloadId}, '')`,
                sql`coalesce(${table.scopeRef}, '')`
            )
            .where(sql`"enabled" = true`),
        index('runtime_quota_policies_org_idx').on(table.organizationId),
        check(
            'runtime_quota_policies_scope_kind_check',
            sql`${table.scopeKind} IN ('organization', 'project', 'environment', 'service', 'workload')`
        ),
        check(
            'runtime_quota_policies_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_quota_policies_limits_object_check',
            sql`jsonb_typeof(${table.limits}) = 'object'`
        ),
        check(
            'runtime_quota_policies_scope_check',
            sql`(
                (${table.scopeKind} = 'organization'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.workloadId} IS NULL
                    AND ${table.scopeRef} = ${table.organizationId})
                OR (${table.scopeKind} = 'project'
                    AND ${table.projectId} IS NOT NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.workloadId} IS NULL
                    AND ${table.scopeRef} = ${table.projectId}::text)
                OR (${table.scopeKind} = 'environment'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NOT NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.workloadId} IS NULL
                    AND ${table.scopeRef} = ${table.environmentId})
                OR (${table.scopeKind} = 'service'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NOT NULL
                    AND ${table.workloadId} IS NULL
                    AND ${table.scopeRef} = ${table.serviceId})
                OR (${table.scopeKind} = 'workload'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.workloadId} IS NOT NULL
                    AND ${table.scopeRef} = ${table.workloadId})
            )`
        ),
    ]
)

export const runtimeAuditRetentionPolicies = pgTable(
    'runtime_audit_retention_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id'),
        maxAgeMs: bigint('max_age_ms', { mode: 'number' }),
        maxEvents: integer('max_events'),
        maxBytes: bigint('max_bytes', { mode: 'number' }),
        enabled: boolean('enabled').notNull().default(true),
        revision: integer('revision').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_audit_retention_policies_active_scope_uidx')
            .on(table.organizationId, sql`coalesce(${table.nodeId}, '')`)
            .where(sql`"enabled" = true`),
        index('runtime_audit_retention_policies_org_idx').on(
            table.organizationId
        ),
        check(
            'runtime_audit_retention_policies_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_audit_retention_policies_node_id_check',
            sql`${table.nodeId} IS NULL OR char_length(${table.nodeId}) > 0`
        ),
        check(
            'runtime_audit_retention_policies_limits_present_check',
            sql`${table.maxAgeMs} IS NOT NULL OR ${table.maxEvents} IS NOT NULL OR ${table.maxBytes} IS NOT NULL`
        ),
        check(
            'runtime_audit_retention_policies_max_age_check',
            sql`${table.maxAgeMs} IS NULL OR ${table.maxAgeMs} > 0`
        ),
        check(
            'runtime_audit_retention_policies_max_events_check',
            sql`${table.maxEvents} IS NULL OR ${table.maxEvents} > 0`
        ),
        check(
            'runtime_audit_retention_policies_max_bytes_check',
            sql`${table.maxBytes} IS NULL OR ${table.maxBytes} > 0`
        ),
    ]
)

export const runtimeAuditCheckpoints = pgTable(
    'runtime_audit_checkpoints',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id').notNull(),
        checkpointId: integer('checkpoint_id').notNull(),
        headSeq: bigint('head_seq', { mode: 'number' }).notNull(),
        headHash: text('head_hash').notNull(),
        digest: text('digest').notNull(),
        actor: text('actor'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
        mirroredAt: timestamp('mirrored_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_audit_checkpoints_node_checkpoint_uidx').on(
            table.organizationId,
            table.nodeId,
            table.checkpointId
        ),
        index('runtime_audit_checkpoints_org_node_idx').on(
            table.organizationId,
            table.nodeId
        ),
        check(
            'runtime_audit_checkpoints_checkpoint_id_check',
            sql`${table.checkpointId} >= 0`
        ),
        check(
            'runtime_audit_checkpoints_head_seq_check',
            sql`${table.headSeq} >= 0`
        ),
        check(
            'runtime_audit_checkpoints_head_hash_check',
            sql`${table.headHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'runtime_audit_checkpoints_digest_check',
            sql`${table.digest} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'runtime_audit_checkpoints_node_id_check',
            sql`char_length(${table.nodeId}) > 0`
        ),
    ]
)

export const runtimeAuditExports = pgTable(
    'runtime_audit_exports',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id').notNull(),
        actor: text('actor'),
        fromSeq: bigint('from_seq', { mode: 'number' }),
        toSeq: bigint('to_seq', { mode: 'number' }),
        eventCount: integer('event_count').notNull(),
        contentHash: text('content_hash').notNull(),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_audit_exports_org_node_created_idx').on(
            table.organizationId,
            table.nodeId,
            table.createdAt.desc()
        ),
        check(
            'runtime_audit_exports_event_count_check',
            sql`${table.eventCount} >= 0`
        ),
        check(
            'runtime_audit_exports_content_hash_check',
            sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'runtime_audit_exports_range_check',
            sql`(
                (${table.fromSeq} IS NULL AND ${table.toSeq} IS NULL)
                OR (${table.fromSeq} IS NOT NULL AND ${table.toSeq} IS NOT NULL
                    AND ${table.fromSeq} >= 0 AND ${table.toSeq} >= ${table.fromSeq})
            )`
        ),
        check(
            'runtime_audit_exports_metadata_object_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
        check(
            'runtime_audit_exports_node_id_check',
            sql`char_length(${table.nodeId}) > 0`
        ),
    ]
)

export type RuntimeQuotaPolicyRow = typeof runtimeQuotaPolicies.$inferSelect
export type RuntimeQuotaPolicyInsert = typeof runtimeQuotaPolicies.$inferInsert
export type RuntimeAuditRetentionPolicyRow =
    typeof runtimeAuditRetentionPolicies.$inferSelect
export type RuntimeAuditRetentionPolicyInsert =
    typeof runtimeAuditRetentionPolicies.$inferInsert
export type RuntimeAuditCheckpointRow =
    typeof runtimeAuditCheckpoints.$inferSelect
export type RuntimeAuditCheckpointInsert =
    typeof runtimeAuditCheckpoints.$inferInsert
export type RuntimeAuditExportRow = typeof runtimeAuditExports.$inferSelect
export type RuntimeAuditExportInsert = typeof runtimeAuditExports.$inferInsert
