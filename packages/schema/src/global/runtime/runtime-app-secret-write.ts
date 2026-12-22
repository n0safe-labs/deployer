import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * H03: app-owned secrets and workload bindings.
 *
 * `runtime_app_owned_secrets.value_ciphertext` is sealed by the `encryptedText`
 * codec; no plaintext secret value column exists. Bindings point at a sealed
 * secret by reference and never copy its value.
 */

export type RuntimeAppOwnedSecretStatus = 'active' | 'revoked'
export type RuntimeAppOwnedSecretBindingStatus =
    'active' | 'revoked' | 'expired'

export const runtimeAppOwnedSecrets = pgTable(
    'runtime_app_owned_secrets',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id').notNull(),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        name: text('name').notNull(),
        valueCiphertext: encryptedText('value_ciphertext').notNull(),
        sizeBytes: integer('size_bytes').notNull(),
        version: integer('version').default(1).notNull(),
        status: text('status')
            .$type<RuntimeAppOwnedSecretStatus>()
            .default('active')
            .notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
        createdBy: text('created_by'),
        rotatedAt: timestamp('rotated_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_owned_secrets_scope_name_uidx').on(
            table.organizationId,
            table.projectId,
            table.environmentId,
            table.serviceId,
            table.name
        ),
        index('runtime_app_owned_secrets_org_service_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.status
        ),
        check(
            'runtime_app_owned_secrets_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_owned_secrets_size_bytes_check',
            sql`${table.sizeBytes} BETWEEN 1 AND 65536`
        ),
        check(
            'runtime_app_owned_secrets_version_check',
            sql`${table.version} >= 1`
        ),
        check(
            'runtime_app_owned_secrets_status_check',
            sql`${table.status} IN ('active', 'revoked')`
        ),
        check(
            'runtime_app_owned_secrets_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const runtimeAppOwnedSecretBindings = pgTable(
    'runtime_app_owned_secret_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id').notNull(),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        secretId: uuid('secret_id')
            .notNull()
            .references(() => runtimeAppOwnedSecrets.id, {
                onDelete: 'cascade',
            }),
        secretRef: text('secret_ref').notNull(),
        name: text('name').notNull(),
        status: text('status')
            .$type<RuntimeAppOwnedSecretBindingStatus>()
            .default('active')
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdBy: text('created_by'),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_owned_secret_bindings_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        uniqueIndex('runtime_app_owned_secret_bindings_active_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.secretRef
            )
            .where(sql`${table.status} = 'active'`),
        check(
            'runtime_app_owned_secret_bindings_secret_ref_check',
            sql`char_length(${table.secretRef}) BETWEEN 1 AND 300`
        ),
        check(
            'runtime_app_owned_secret_bindings_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_owned_secret_bindings_status_check',
            sql`${table.status} IN ('active', 'revoked', 'expired')`
        ),
    ]
)

export type RuntimeAppOwnedSecretRow =
    typeof runtimeAppOwnedSecrets.$inferSelect
export type RuntimeAppOwnedSecretInsert =
    typeof runtimeAppOwnedSecrets.$inferInsert
export type RuntimeAppOwnedSecretBindingRow =
    typeof runtimeAppOwnedSecretBindings.$inferSelect
export type RuntimeAppOwnedSecretBindingInsert =
    typeof runtimeAppOwnedSecretBindings.$inferInsert
