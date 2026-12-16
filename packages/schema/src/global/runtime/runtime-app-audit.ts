import { sql } from 'drizzle-orm'
import {
    bigserial,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * G03: runtime-app service audit trail (storage, database, secrets actions).
 *
 * Append-only rows name the action, resource and outcome plus correlation ids.
 * They NEVER carry secret material; `metadata` is non-secret context only.
 */

export type RuntimeAppAuditOutcome = 'allowed' | 'denied' | 'failed'

export const runtimeAppAuditEvents = pgTable(
    'runtime_app_audit_events',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id'),
        deploymentId: text('deployment_id'),
        workloadId: text('workload_id'),
        action: text('action').notNull(),
        resourceType: text('resource_type').notNull(),
        resourceId: text('resource_id'),
        outcome: text('outcome').$type<RuntimeAppAuditOutcome>().notNull(),
        reason: text('reason'),
        requestId: text('request_id'),
        traceparent: text('traceparent'),
        leaseId: uuid('lease_id'),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_audit_events_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('runtime_app_audit_events_service_created_idx').on(
            table.serviceId,
            table.createdAt.desc()
        ),
        index('runtime_app_audit_events_action_created_idx').on(
            table.action,
            table.createdAt.desc()
        ),
        check(
            'runtime_app_audit_events_outcome_check',
            sql`${table.outcome} IN ('allowed', 'denied', 'failed')`
        ),
    ]
)

export type RuntimeAppAuditEventRow = typeof runtimeAppAuditEvents.$inferSelect
export type RuntimeAppAuditEventInsert =
    typeof runtimeAppAuditEvents.$inferInsert
