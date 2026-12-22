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

import { encryptedText } from '../../codecs/codec-registry'

/**
 * I06 F1 — persisted cluster setup spec revisions, one-time signed join
 * capabilities and the cluster signing keys.
 *
 * These are platform-scoped rows (no tenant organization column): the cluster
 * spec describes the whole platform cluster and the operator API is gated by
 * the platform operator role. A join code is never stored in plaintext — only
 * its SHA-256 token hash and metadata are persisted, and its signed capability
 * is verified against the Ed25519 public key carried in the payload. The
 * signing key's private PEM is an `encryptedText` column, sealed on write.
 *
 * `cluster_spec_revisions` is append-only: every edit inserts revision N+1
 * after checking the caller's expected revision. `cluster_join_capabilities`
 * is one row per issued jti/token hash; redemption is a single conditional
 * `issued → used` transition so a code is one-time even under a race.
 */

export type ClusterDatabaseMode = 'managed' | 'external' | 'unknown'
export type ClusterJoinRoleCap = 'worker' | 'manager'
export type ClusterJoinCapabilityStatus =
    'issued' | 'used' | 'revoked' | 'expired'
export type ClusterSetupSigningKeyStatus = 'active' | 'previous' | 'revoked'

export type ClusterRolePolicy = {
    readonly allowManagerJoins: boolean
}

export const clusterSpecRevisions = pgTable(
    'cluster_spec_revisions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        clusterId: text('cluster_id').notNull(),
        revision: integer('revision').notNull(),
        name: text('name').notNull(),
        founderAddrs: jsonb('founder_addrs').$type<string[]>().notNull(),
        databaseMode: text('database_mode')
            .$type<ClusterDatabaseMode>()
            .notNull(),
        dashboardEnabled: boolean('dashboard_enabled').notNull(),
        rolePolicy: jsonb('role_policy').$type<ClusterRolePolicy>().notNull(),
        specHash: text('spec_hash').notNull(),
        signature: text('signature').notNull(),
        signedAt: timestamp('signed_at', { withTimezone: true }).notNull(),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('cluster_spec_revisions_cluster_revision_uidx').on(
            table.clusterId,
            table.revision
        ),
        index('cluster_spec_revisions_cluster_revision_idx').on(
            table.clusterId,
            table.revision.desc()
        ),
        check(
            'cluster_spec_revisions_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'cluster_spec_revisions_name_check',
            sql`char_length(${table.name}) >= 1`
        ),
        check(
            'cluster_spec_revisions_database_mode_check',
            sql`${table.databaseMode} IN ('managed', 'external', 'unknown')`
        ),
        check(
            'cluster_spec_revisions_founder_addrs_check',
            sql`jsonb_typeof(${table.founderAddrs}) = 'array'`
        ),
        check(
            'cluster_spec_revisions_role_policy_check',
            sql`jsonb_typeof(${table.rolePolicy}) = 'object'`
        ),
        check(
            'cluster_spec_revisions_spec_hash_check',
            sql`${table.specHash} ~ '^[0-9a-f]{64}$'`
        ),
    ]
)

export const clusterJoinCapabilities = pgTable(
    'cluster_join_capabilities',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        jti: text('jti').notNull(),
        clusterId: text('cluster_id').notNull(),
        specRevision: integer('spec_revision').notNull(),
        roleCap: text('role_cap').$type<ClusterJoinRoleCap>().notNull(),
        founderAddrs: jsonb('founder_addrs').$type<string[]>().notNull(),
        tokenHash: text('token_hash').notNull(),
        status: text('status')
            .$type<ClusterJoinCapabilityStatus>()
            .default('issued')
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        usedAt: timestamp('used_at', { withTimezone: true }),
        usedByNodeId: text('used_by_node_id'),
        issuedBy: text('issued_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    },
    (table) => [
        uniqueIndex('cluster_join_capabilities_jti_uidx').on(table.jti),
        uniqueIndex('cluster_join_capabilities_token_hash_uidx').on(
            table.tokenHash
        ),
        index('cluster_join_capabilities_cluster_status_idx').on(
            table.clusterId,
            table.status
        ),
        index('cluster_join_capabilities_expires_at_idx').on(table.expiresAt),
        check(
            'cluster_join_capabilities_role_cap_check',
            sql`${table.roleCap} IN ('worker', 'manager')`
        ),
        check(
            'cluster_join_capabilities_status_check',
            sql`${table.status} IN ('issued', 'used', 'revoked', 'expired')`
        ),
        check(
            'cluster_join_capabilities_spec_revision_check',
            sql`${table.specRevision} >= 1`
        ),
        check(
            'cluster_join_capabilities_founder_addrs_check',
            sql`jsonb_typeof(${table.founderAddrs}) = 'array'`
        ),
        check(
            'cluster_join_capabilities_token_hash_check',
            sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`
        ),
    ]
)

export const clusterSetupSigningKeys = pgTable(
    'cluster_setup_signing_keys',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        kid: text('kid').notNull(),
        algorithm: text('algorithm').default('Ed25519').notNull(),
        publicKeyJwk: jsonb('public_key_jwk')
            .$type<Record<string, unknown>>()
            .notNull(),
        privateKeyPem: encryptedText('private_key_pem').notNull(),
        status: text('status')
            .$type<ClusterSetupSigningKeyStatus>()
            .default('active')
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    },
    (table) => [
        uniqueIndex('cluster_setup_signing_keys_kid_uidx').on(table.kid),
        index('cluster_setup_signing_keys_status_idx').on(table.status),
        check(
            'cluster_setup_signing_keys_status_check',
            sql`${table.status} IN ('active', 'previous', 'revoked')`
        ),
    ]
)

export type ClusterSpecRevisionRow = typeof clusterSpecRevisions.$inferSelect
export type NewClusterSpecRevisionRow = typeof clusterSpecRevisions.$inferInsert
export type ClusterJoinCapabilityRow =
    typeof clusterJoinCapabilities.$inferSelect
export type NewClusterJoinCapabilityRow =
    typeof clusterJoinCapabilities.$inferInsert
export type ClusterSetupSigningKeyRow =
    typeof clusterSetupSigningKeys.$inferSelect
export type NewClusterSetupSigningKeyRow =
    typeof clusterSetupSigningKeys.$inferInsert
