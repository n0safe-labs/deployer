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
 * G05 multi-node workload credential lifecycle (migration 0288).
 *
 * The legacy `workload_credentials` Drizzle definition lives in
 * `./workload-token.ts` and stays untouched for existing readers. This module
 * declares the same physical table with the 0288 additive columns plus the
 * two new ledger tables so lifecycle code can read/write the new fields with
 * full typing. Existing code selecting the old table keeps working because
 * the new columns are additive (with `environment_id` nullable).
 */
export type WorkloadCredentialLifecycleStatus =
    'active' | 'retiring' | 'revoked'

export type WorkloadCredentialEventType =
    'issued' | 'rotated' | 'renewed' | 'revoked' | 'synced' | 'sync_failed'

export type WorkloadCredentialNodeSyncStatus = 'synced' | 'failed' | 'pending'

/** Same physical `workload_credentials` table, including the 0288 columns. */
export const workloadCredentialsLifecycle = pgTable(
    'workload_credentials',
    {
        credentialId: text('credential_id').primaryKey(),
        tokenHash: text('token_hash').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: text('project_id').notNull(),
        workloadId: text('workload_id').notNull(),
        serviceId: text('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment').notNull(),
        environmentId: text('environment_id'),
        nodeId: text('node_id').notNull(),
        targetNodeIds: jsonb('target_node_ids')
            .$type<readonly string[]>()
            .notNull(),
        scopes: jsonb('scopes').$type<readonly string[]>().notNull(),
        status: text('status')
            .$type<WorkloadCredentialLifecycleStatus>()
            .notNull()
            .default('active'),
        generation: integer('generation').notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        rotatedFrom: text('rotated_from'),
        overlapExpiresAt: timestamp('overlap_expires_at', {
            withTimezone: true,
        }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        renewedAt: timestamp('renewed_at', { withTimezone: true }),
        rotationReason: text('rotation_reason'),
        revokedBy: text('revoked_by'),
        revokeReason: text('revoke_reason'),
        auditRequestId: text('audit_request_id'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('workload_credentials_org_deployment_idx').on(
            table.organizationId,
            table.deploymentId
        ),
        check(
            'workload_credentials_target_node_ids_check',
            sql`jsonb_typeof(${table.targetNodeIds}) = 'array' AND jsonb_array_length(${table.targetNodeIds}) > 0`
        ),
    ]
)

/** Append-only credential lifecycle / operator audit event ledger. */
export const workloadCredentialEvents = pgTable(
    'workload_credential_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        credentialId: text('credential_id').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: text('project_id'),
        deploymentId: text('deployment_id'),
        serviceId: text('service_id'),
        nodeId: text('node_id'),
        eventType: text('event_type')
            .$type<WorkloadCredentialEventType>()
            .notNull(),
        actor: text('actor'),
        reason: text('reason'),
        generation: integer('generation').notNull(),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        auditRequestId: text('audit_request_id'),
        occurredAt: timestamp('occurred_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('workload_credential_events_credential_occurred_idx').on(
            table.credentialId,
            table.occurredAt
        ),
        index('workload_credential_events_org_occurred_idx').on(
            table.organizationId,
            table.occurredAt
        ),
        check(
            'workload_credential_events_type_check',
            sql`${table.eventType} IN ('issued', 'rotated', 'renewed', 'revoked', 'synced', 'sync_failed')`
        ),
        check(
            'workload_credential_events_generation_check',
            sql`${table.generation} >= 1`
        ),
    ]
)

/** Per-target-node projection sync state, unique per credential+node. */
export const workloadCredentialNodeSyncs = pgTable(
    'workload_credential_node_syncs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        credentialId: text('credential_id').notNull(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id').notNull(),
        targetNodeId: text('target_node_id').notNull(),
        status: text('status')
            .$type<WorkloadCredentialNodeSyncStatus>()
            .notNull()
            .default('pending'),
        generation: integer('generation').notNull(),
        syncedAt: timestamp('synced_at', { withTimezone: true }),
        error: text('error'),
        attempt: integer('attempt').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('workload_credential_node_syncs_credential_node_uq').on(
            table.credentialId,
            table.nodeId
        ),
        index('workload_credential_node_syncs_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'workload_credential_node_syncs_status_check',
            sql`${table.status} IN ('synced', 'failed', 'pending')`
        ),
        check(
            'workload_credential_node_syncs_generation_check',
            sql`${table.generation} >= 1`
        ),
        check(
            'workload_credential_node_syncs_attempt_check',
            sql`${table.attempt} >= 1`
        ),
    ]
)

export type WorkloadCredentialLifecycleRow =
    typeof workloadCredentialsLifecycle.$inferSelect
export type WorkloadCredentialEventRow =
    typeof workloadCredentialEvents.$inferSelect
export type WorkloadCredentialNodeSyncRow =
    typeof workloadCredentialNodeSyncs.$inferSelect
