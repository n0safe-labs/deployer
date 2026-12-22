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
 * G09 — tenant/platform named secrets with immutable sealed versions.
 *
 * `platform_secrets` is the named pointer; `platform_secret_versions` holds one
 * immutable, `encryptedText`-sealed row per version. Reads never select
 * `value_ciphertext` except the single guarded reveal path. The audit ledger
 * records who did what and which version, never the value.
 *
 * The `encryptedText` codec seals on write, so the column is ciphertext at rest
 * while the application sees plaintext only at reveal time.
 */

export type PlatformSecretKind = 'string' | 'secret' | 'file'

export type PlatformSecretVersionStatus = 'active' | 'retired'

export type PlatformSecretAuditAction =
    'created' | 'updated' | 'rotated' | 'revealed' | 'deleted'

export const platformSecrets = pgTable(
    'platform_secrets',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        /** Null = organization-wide; set with `environmentId` for narrower scope. */
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        key: text('key').notNull(),
        kind: text('kind').$type<PlatformSecretKind>().notNull(),
        description: text('description'),
        currentVersion: integer('current_version').notNull().default(1),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        rowVersion: integer('row_version').notNull().default(1),
    },
    (table) => [
        uniqueIndex('platform_secrets_scope_key_uidx').on(
            table.organizationId,
            sql`COALESCE(${table.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            sql`COALESCE(${table.environmentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            table.key
        ),
        index('platform_secrets_org_idx').on(
            table.organizationId,
            table.projectId,
            table.environmentId
        ),
        check(
            'platform_secrets_kind_check',
            sql`${table.kind} IN ('string', 'secret', 'file')`
        ),
        check(
            'platform_secrets_key_check',
            sql`char_length(${table.key}) BETWEEN 1 AND 200`
        ),
        check(
            'platform_secrets_scope_check',
            sql`${table.environmentId} IS NULL OR ${table.projectId} IS NOT NULL`
        ),
        check(
            'platform_secrets_current_version_check',
            sql`${table.currentVersion} >= 1`
        ),
        check(
            'platform_secrets_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const platformSecretVersions = pgTable(
    'platform_secret_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        secretId: uuid('secret_id')
            .notNull()
            .references(() => platformSecrets.id, { onDelete: 'cascade' }),
        version: integer('version').notNull(),
        kind: text('kind').$type<PlatformSecretKind>().notNull(),
        /** Sealed by `encryptedText`; immutable after insert. */
        valueCiphertext: encryptedText('value_ciphertext').notNull(),
        sizeBytes: integer('size_bytes').notNull(),
        origin: text('origin')
            .$type<'create' | 'update' | 'rotate'>()
            .notNull()
            .default('create'),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        status: text('status')
            .$type<PlatformSecretVersionStatus>()
            .default('active')
            .notNull(),
        retiredAt: timestamp('retired_at', { withTimezone: true }),
        retiredBy: text('retired_by'),
    },
    (table) => [
        uniqueIndex('platform_secret_versions_secret_version_uidx').on(
            table.secretId,
            table.version
        ),
        index('platform_secret_versions_secret_status_idx').on(
            table.secretId,
            table.status
        ),
        check(
            'platform_secret_versions_kind_check',
            sql`${table.kind} IN ('string', 'secret', 'file')`
        ),
        check(
            'platform_secret_versions_status_check',
            sql`${table.status} IN ('active', 'retired')`
        ),
        check(
            'platform_secret_versions_origin_check',
            sql`${table.origin} IN ('create', 'update', 'rotate')`
        ),
        check(
            'platform_secret_versions_version_check',
            sql`${table.version} >= 1`
        ),
        check(
            'platform_secret_versions_size_check',
            sql`${table.sizeBytes} >= 0 AND ${table.sizeBytes} <= 1048576`
        ),
    ]
)

export const platformSecretAuditEvents = pgTable(
    'platform_secret_audit_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        secretId: uuid('secret_id').references(() => platformSecrets.id, {
            onDelete: 'set null',
        }),
        organizationId: text('organization_id').notNull(),
        action: text('action').$type<PlatformSecretAuditAction>().notNull(),
        version: integer('version'),
        actorId: text('actor_id'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('platform_secret_audit_events_secret_created_idx').on(
            table.secretId,
            table.createdAt
        ),
        check(
            'platform_secret_audit_events_action_check',
            sql`${table.action} IN ('created', 'updated', 'rotated', 'revealed', 'deleted')`
        ),
    ]
)
