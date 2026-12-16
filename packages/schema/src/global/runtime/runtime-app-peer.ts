import { sql } from 'drizzle-orm'
import {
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

/**
 * G05: peer workload authentication grants, keys, revocations and audiences.
 *
 * A grant allows one source service to mint short-lived signed peer assertions
 * for one target service inside one tenant. Key rows persist only a key hash:
 * the signing key is derived from the platform secret ring at mint/verify time.
 * Revocations cover a grant, a key, a service/deployment or one assertion jti.
 */

export type RuntimeAppPeerGrantStatus = 'active' | 'revoked'
export type RuntimeAppPeerKeyStatus = 'active' | 'retired' | 'revoked'
export type RuntimeAppPeerKeyAlgorithm = 'hmac-sha256'

export const runtimeAppPeerGrants = pgTable(
    'runtime_app_peer_grants',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        sourceServiceId: uuid('source_service_id').notNull(),
        targetServiceId: uuid('target_service_id').notNull(),
        allowedScopes: jsonb('allowed_scopes')
            .$type<string[]>()
            .default([])
            .notNull(),
        allowedAudiences: jsonb('allowed_audiences')
            .$type<string[]>()
            .default(['peer'])
            .notNull(),
        status: text('status')
            .$type<RuntimeAppPeerGrantStatus>()
            .default('active')
            .notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdBy: text('created_by'),
        reason: text('reason'),
        revision: integer('revision').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_peer_grants_active_pair_uidx')
            .on(
                table.organizationId,
                table.sourceServiceId,
                table.targetServiceId,
                sql`COALESCE(${table.environmentId}, '00000000-0000-0000-0000-000000000000'::uuid)`
            )
            .where(sql`${table.status} = 'active'`),
        index('runtime_app_peer_grants_org_source_idx').on(
            table.organizationId,
            table.sourceServiceId,
            table.status
        ),
        index('runtime_app_peer_grants_org_target_idx').on(
            table.organizationId,
            table.targetServiceId,
            table.status
        ),
        index('runtime_app_peer_grants_org_project_idx').on(
            table.organizationId,
            table.projectId,
            table.environmentId
        ),
        check(
            'runtime_app_peer_grants_status_check',
            sql`${table.status} IN ('active', 'revoked')`
        ),
        check(
            'runtime_app_peer_grants_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_app_peer_grants_source_target_check',
            sql`${table.sourceServiceId} <> ${table.targetServiceId}`
        ),
        check(
            'runtime_app_peer_grants_allowed_scopes_array_check',
            sql`jsonb_typeof(${table.allowedScopes}) = 'array'`
        ),
        check(
            'runtime_app_peer_grants_allowed_audiences_array_check',
            sql`jsonb_typeof(${table.allowedAudiences}) = 'array'`
        ),
    ]
)

export const runtimeAppPeerKeys = pgTable(
    'runtime_app_peer_keys',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        grantId: uuid('grant_id')
            .notNull()
            .references(() => runtimeAppPeerGrants.id, { onDelete: 'cascade' }),
        sourceServiceId: uuid('source_service_id').notNull(),
        targetServiceId: uuid('target_service_id').notNull(),
        keyId: text('key_id').notNull(),
        /** SHA-256 hex of the derived key material; never the key itself. */
        keyHash: text('key_hash').notNull(),
        algorithm: text('algorithm')
            .$type<RuntimeAppPeerKeyAlgorithm>()
            .default('hmac-sha256')
            .notNull(),
        status: text('status')
            .$type<RuntimeAppPeerKeyStatus>()
            .default('active')
            .notNull(),
        generation: integer('generation').default(1).notNull(),
        notBefore: timestamp('not_before', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_peer_keys_key_id_uidx').on(table.keyId),
        uniqueIndex('runtime_app_peer_keys_grant_generation_uidx').on(
            table.grantId,
            table.generation
        ),
        index('runtime_app_peer_keys_grant_status_idx').on(
            table.grantId,
            table.status
        ),
        index('runtime_app_peer_keys_org_service_idx').on(
            table.organizationId,
            table.sourceServiceId,
            table.status
        ),
        check(
            'runtime_app_peer_keys_status_check',
            sql`${table.status} IN ('active', 'retired', 'revoked')`
        ),
        check(
            'runtime_app_peer_keys_algorithm_check',
            sql`${table.algorithm} IN ('hmac-sha256')`
        ),
        check(
            'runtime_app_peer_keys_generation_check',
            sql`${table.generation} >= 1`
        ),
        check(
            'runtime_app_peer_keys_key_id_check',
            sql`char_length(${table.keyId}) BETWEEN 1 AND 200`
        ),
        check(
            'runtime_app_peer_keys_key_hash_check',
            sql`char_length(${table.keyHash}) BETWEEN 32 AND 128`
        ),
    ]
)

export const runtimeAppPeerRevocations = pgTable(
    'runtime_app_peer_revocations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        grantId: uuid('grant_id').references(() => runtimeAppPeerGrants.id, {
            onDelete: 'cascade',
        }),
        keyId: text('key_id'),
        serviceId: uuid('service_id'),
        deploymentId: text('deployment_id'),
        credentialJti: text('credential_jti'),
        revokedAt: timestamp('revoked_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        revokedBy: text('revoked_by'),
        reason: text('reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_peer_revocations_uidx').on(
            table.organizationId,
            sql`COALESCE(${table.grantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            sql`COALESCE(${table.keyId}, '')`,
            sql`COALESCE(${table.credentialJti}, '')`
        ),
        index('runtime_app_peer_revocations_org_revoked_idx').on(
            table.organizationId,
            table.revokedAt.desc()
        ),
        index('runtime_app_peer_revocations_grant_idx').on(table.grantId),
        index('runtime_app_peer_revocations_jti_idx')
            .on(table.organizationId, table.credentialJti)
            .where(sql`${table.credentialJti} IS NOT NULL`),
        check(
            'runtime_app_peer_revocations_selector_check',
            sql`${table.grantId} IS NOT NULL OR ${table.keyId} IS NOT NULL OR ${table.serviceId} IS NOT NULL OR ${table.deploymentId} IS NOT NULL OR ${table.credentialJti} IS NOT NULL`
        ),
    ]
)

export const runtimeAppPeerAudiences = pgTable(
    'runtime_app_peer_audiences',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        grantId: uuid('grant_id')
            .notNull()
            .references(() => runtimeAppPeerGrants.id, { onDelete: 'cascade' }),
        audience: text('audience').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_peer_audiences_grant_audience_uidx').on(
            table.grantId,
            table.audience
        ),
        index('runtime_app_peer_audiences_audience_idx').on(table.audience),
        check(
            'runtime_app_peer_audiences_audience_check',
            sql`char_length(${table.audience}) BETWEEN 1 AND 200`
        ),
    ]
)

export type RuntimeAppPeerGrantRow = typeof runtimeAppPeerGrants.$inferSelect
export type RuntimeAppPeerGrantInsert = typeof runtimeAppPeerGrants.$inferInsert
export type RuntimeAppPeerKeyRow = typeof runtimeAppPeerKeys.$inferSelect
export type RuntimeAppPeerKeyInsert = typeof runtimeAppPeerKeys.$inferInsert
export type RuntimeAppPeerRevocationRow =
    typeof runtimeAppPeerRevocations.$inferSelect
export type RuntimeAppPeerRevocationInsert =
    typeof runtimeAppPeerRevocations.$inferInsert
export type RuntimeAppPeerAudienceRow =
    typeof runtimeAppPeerAudiences.$inferSelect
export type RuntimeAppPeerAudienceInsert =
    typeof runtimeAppPeerAudiences.$inferInsert
