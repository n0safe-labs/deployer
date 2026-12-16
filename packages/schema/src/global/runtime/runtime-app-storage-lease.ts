import { sql } from 'drizzle-orm'
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * G03: leases for workload-scoped storage credentials.
 *
 * The table records which workload may use which bucket/prefix and when the
 * credential expires. It stores only the access key id needed for revocation,
 * never the secret access key or session token. The partial unique index
 * allows one active lease per workload/bucket; rotation revokes the previous
 * row first.
 */

export type RuntimeAppStorageCredentialLeaseStatus =
    'active' | 'expired' | 'revoked' | 'failed'

export const runtimeAppStorageCredentialLeases = pgTable(
    'runtime_app_storage_credential_leases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        bucketId: uuid('bucket_id').notNull(),
        bucketName: text('bucket_name').notNull(),
        prefix: text('prefix'),
        accessKeyId: text('access_key_id').notNull(),
        status: text('status')
            .$type<RuntimeAppStorageCredentialLeaseStatus>()
            .default('active')
            .notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        lastError: text('last_error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_storage_credential_leases_active_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.bucketId
            )
            .where(sql`${table.status} = 'active'`),
        index('runtime_app_storage_credential_leases_workload_bucket_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.bucketId,
            table.status
        ),
        index('runtime_app_storage_credential_leases_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runtime_app_storage_credential_leases_status_check',
            sql`${table.status} IN ('active', 'expired', 'revoked', 'failed')`
        ),
        check(
            'runtime_app_storage_credential_leases_bucket_name_check',
            sql`char_length(${table.bucketName}) > 0`
        ),
    ]
)

export type RuntimeAppStorageCredentialLeaseRow =
    typeof runtimeAppStorageCredentialLeases.$inferSelect
export type RuntimeAppStorageCredentialLeaseInsert =
    typeof runtimeAppStorageCredentialLeases.$inferInsert
