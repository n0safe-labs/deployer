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
} from 'drizzle-orm/pg-core'

/**
 * Workload runtime credential lifecycle (F01).
 *
 * Each row is one issued credential's hash and claims metadata — the
 * plaintext token never appears here. A new deployment of a workload rotates
 * the prior active row to `retiring` with a bounded overlap window
 * (`overlap_expires_at`, at most 72h) and inserts the new active row with
 * `rotated_from` pointing at the prior credential; revocation flips the row
 * to `revoked` immediately. The partial unique index keeps at most one
 * active credential per `workload_id`.
 */
export type WorkloadCredentialStatus = 'active' | 'retiring' | 'revoked'

export const workloadCredentials = pgTable(
    'workload_credentials',
    {
        credentialId: text('credential_id').primaryKey(),
        /** sha256 hex of the bearer token. */
        tokenHash: text('token_hash').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: text('project_id').notNull(),
        workloadId: text('workload_id').notNull(),
        serviceId: text('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment').notNull(),
        nodeId: text('node_id').notNull(),
        scopes: jsonb('scopes').$type<readonly string[]>().notNull(),
        status: text('status')
            .$type<WorkloadCredentialStatus>()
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
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('workload_credentials_token_hash_uq').on(table.tokenHash),
        uniqueIndex('workload_credentials_active_workload_uq')
            .on(table.workloadId)
            .where(sql`${table.status} = 'active'`),
        index('workload_credentials_workload_status_idx').on(
            table.workloadId,
            table.status
        ),
        index('workload_credentials_node_status_idx').on(
            table.nodeId,
            table.status
        ),
        index('workload_credentials_deployment_idx').on(table.deploymentId),
        index('workload_credentials_expires_idx').on(table.expiresAt),
        check(
            'workload_credentials_status_check',
            sql`${table.status} IN ('active', 'retiring', 'revoked')`
        ),
        check(
            'workload_credentials_generation_check',
            sql`${table.generation} >= 1`
        ),
    ]
)
