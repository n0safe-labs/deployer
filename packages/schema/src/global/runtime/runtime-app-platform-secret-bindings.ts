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

import { platformSecrets } from './platform-secret'
import { runtimeAppSecretGrants } from './runtime-app-secrets'

/**
 * H03: workload bindings to platform secrets and step-up proof receipts.
 *
 * `sealed_reference_ciphertext` is sealed by the `encryptedText` codec.
 * Step-up proofs store token/resource hashes and a nonce, never credentials.
 */

export type RuntimeAppPlatformSecretVersionMode = 'pinned' | 'latest'
export type RuntimeAppPlatformSecretBindingStatus =
    'active' | 'revoked' | 'expired'
export type RuntimeAppStepUpProofAction =
    'secret.resolve' | 'secret.bind' | 'secret.reveal' | 'secret.write'
export type RuntimeAppStepUpProofStatus =
    'issued' | 'used' | 'expired' | 'revoked'

export const runtimeAppPlatformSecretBindings = pgTable(
    'runtime_app_platform_secret_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id'),
        workloadId: text('workload_id'),
        grantId: uuid('grant_id').references(() => runtimeAppSecretGrants.id, {
            onDelete: 'set null',
        }),
        platformSecretId: uuid('platform_secret_id')
            .notNull()
            .references(() => platformSecrets.id, { onDelete: 'cascade' }),
        platformSecretKey: text('platform_secret_key').notNull(),
        versionMode: text('version_mode')
            .$type<RuntimeAppPlatformSecretVersionMode>()
            .default('pinned')
            .notNull(),
        pinnedVersion: integer('pinned_version'),
        sealedReferenceCiphertext: encryptedText(
            'sealed_reference_ciphertext'
        ).notNull(),
        status: text('status')
            .$type<RuntimeAppPlatformSecretBindingStatus>()
            .default('active')
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        rotatedAt: timestamp('rotated_at', { withTimezone: true }),
        revision: integer('revision').default(1).notNull(),
        createdBy: text('created_by'),
        revokedBy: text('revoked_by'),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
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
        index('runtime_app_platform_secret_bindings_org_service_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.status
        ),
        index('runtime_app_platform_secret_bindings_platform_secret_idx').on(
            table.platformSecretId
        ),
        index('runtime_app_platform_secret_bindings_expires_idx').on(
            table.expiresAt
        ),
        uniqueIndex('runtime_app_platform_secret_bindings_active_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                sql`COALESCE(${table.deploymentId}, '')`,
                table.platformSecretId
            )
            .where(sql`${table.status} = 'active'`),
        check(
            'runtime_app_platform_secret_bindings_version_mode_check',
            sql`${table.versionMode} IN ('pinned', 'latest')`
        ),
        check(
            'runtime_app_platform_secret_bindings_pinned_version_check',
            sql`${table.pinnedVersion} IS NULL OR ${table.pinnedVersion} >= 1`
        ),
        check(
            'runtime_app_platform_secret_bindings_pinned_required_check',
            sql`${table.versionMode} <> 'pinned' OR ${table.pinnedVersion} IS NOT NULL`
        ),
        check(
            'runtime_app_platform_secret_bindings_status_check',
            sql`${table.status} IN ('active', 'revoked', 'expired')`
        ),
        check(
            'runtime_app_platform_secret_bindings_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_app_platform_secret_bindings_platform_secret_key_check',
            sql`char_length(${table.platformSecretKey}) BETWEEN 1 AND 200`
        ),
        check(
            'runtime_app_platform_secret_bindings_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
    ]
)

export const runtimeAppStepUpProofs = pgTable(
    'runtime_app_step_up_proofs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        credentialJti: text('credential_jti'),
        principalHash: text('principal_hash').notNull(),
        action: text('action').$type<RuntimeAppStepUpProofAction>().notNull(),
        resourceRef: text('resource_ref').notNull(),
        tokenHash: text('token_hash').notNull(),
        nonce: text('nonce').notNull(),
        status: text('status')
            .$type<RuntimeAppStepUpProofStatus>()
            .default('issued')
            .notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        usedAt: timestamp('used_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_step_up_proofs_token_hash_uidx').on(
            table.tokenHash
        ),
        index(
            'runtime_app_step_up_proofs_org_service_deployment_status_idx'
        ).on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        index('runtime_app_step_up_proofs_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runtime_app_step_up_proofs_action_check',
            sql`${table.action} IN ('secret.resolve', 'secret.bind', 'secret.reveal', 'secret.write')`
        ),
        check(
            'runtime_app_step_up_proofs_action_length_check',
            sql`char_length(${table.action}) BETWEEN 1 AND 64`
        ),
        check(
            'runtime_app_step_up_proofs_status_check',
            sql`${table.status} IN ('issued', 'used', 'expired', 'revoked')`
        ),
        check(
            'runtime_app_step_up_proofs_resource_ref_check',
            sql`char_length(${table.resourceRef}) BETWEEN 1 AND 300`
        ),
        check(
            'runtime_app_step_up_proofs_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
    ]
)

export type RuntimeAppPlatformSecretBindingRow =
    typeof runtimeAppPlatformSecretBindings.$inferSelect
export type RuntimeAppPlatformSecretBindingInsert =
    typeof runtimeAppPlatformSecretBindings.$inferInsert
export type RuntimeAppStepUpProofRow =
    typeof runtimeAppStepUpProofs.$inferSelect
export type RuntimeAppStepUpProofInsert =
    typeof runtimeAppStepUpProofs.$inferInsert
