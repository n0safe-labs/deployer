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
 * H03: short-lived database credential leases issued to runtime-app
 * deployments/workloads. `credential_ciphertext` is sealed by the
 * `encryptedText` codec; no plaintext password column exists.
 *
 * The SQL migration enforces the `managed_databases(id)` foreign key with
 * cascade delete; the mirror keeps the scope column plain uuid so schema
 * modules can be imported without pulling the deployment/auth package graph.
 */

export type RuntimeAppDatabaseCredentialLeaseEngine =
    'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
export type RuntimeAppDatabaseCredentialLeaseStatus =
    'active' | 'overlap' | 'used' | 'expired' | 'revoked' | 'failed'

export const runtimeAppDatabaseCredentialLeases = pgTable(
    'runtime_app_database_credential_leases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id').notNull(),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        managedDatabaseId: uuid('managed_database_id').notNull(),
        databaseName: text('database_name').notNull(),
        engine: text('engine')
            .$type<RuntimeAppDatabaseCredentialLeaseEngine>()
            .notNull(),
        username: text('username').notNull(),
        role: text('role'),
        secretRef: text('secret_ref').notNull(),
        generation: integer('generation').default(1).notNull(),
        status: text('status')
            .$type<RuntimeAppDatabaseCredentialLeaseStatus>()
            .default('active')
            .notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        overlapExpiresAt: timestamp('overlap_expires_at', {
            withTimezone: true,
        }),
        redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        credentialCiphertext: encryptedText('credential_ciphertext').notNull(),
        idempotencyKey: text('idempotency_key'),
        requestHash: text('request_hash'),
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
        index('runtime_app_database_credential_leases_scope_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId
        ),
        index('runtime_app_database_credential_leases_managed_database_idx').on(
            table.managedDatabaseId
        ),
        index('runtime_app_database_credential_leases_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        uniqueIndex('runtime_app_database_credential_leases_active_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.managedDatabaseId
            )
            .where(sql`${table.status} = 'active'`),
        uniqueIndex('runtime_app_database_credential_leases_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.workloadId,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        check(
            'runtime_app_database_credential_leases_engine_check',
            sql`${table.engine} IN ('postgres', 'mysql', 'mariadb', 'mongodb', 'redis')`
        ),
        check(
            'runtime_app_database_credential_leases_status_check',
            sql`${table.status} IN ('active', 'overlap', 'used', 'expired', 'revoked', 'failed')`
        ),
        check(
            'runtime_app_database_credential_leases_generation_check',
            sql`${table.generation} >= 1`
        ),
        check(
            'runtime_app_database_credential_leases_expiry_check',
            sql`${table.expiresAt} > ${table.issuedAt}`
        ),
        check(
            'runtime_app_database_credential_leases_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
    ]
)

export type RuntimeAppDatabaseCredentialLeaseRow =
    typeof runtimeAppDatabaseCredentialLeases.$inferSelect
export type RuntimeAppDatabaseCredentialLeaseInsert =
    typeof runtimeAppDatabaseCredentialLeases.$inferInsert
