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
 * Service accounts (`H06`): non-human identities with scoped roles and rotatable
 * bearer tokens. `organization_id` and `created_by` are plain text with NO Drizzle
 * references (`service-account.ts` is re-exported from `auth.ts`, so an import back
 * would create a cycle); the SQL migration carries the guarded FKs.
 */
export const serviceAccounts = pgTable(
    'service_accounts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        name: text('name').notNull(),
        description: text('description'),
        role: text('role').notNull(),
        status: text('status').notNull().default('active'),
        createdBy: text('created_by'),
        expiresAt: timestamp('expires_at'),
        revokedAt: timestamp('revoked_at'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('service_accounts_organization_id_idx').on(table.organizationId),
        uniqueIndex('service_accounts_org_name_live_uidx')
            .on(table.organizationId, table.name)
            .where(sql`${table.revokedAt} is null`),
        check(
            'service_accounts_status_check',
            sql`${table.status} in ('active', 'revoked')`
        ),
    ]
)

export const serviceAccountTokens = pgTable(
    'service_account_tokens',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceAccountId: uuid('service_account_id')
            .notNull()
            .references(() => serviceAccounts.id, { onDelete: 'cascade' }),
        name: text('name'),
        tokenPrefix: text('token_prefix').notNull(),
        tokenHash: text('token_hash').notNull(),
        role: text('role').notNull(),
        expiresAt: timestamp('expires_at').notNull(),
        rotatedFromId: uuid('rotated_from_id'),
        revokedAt: timestamp('revoked_at'),
        lastUsedAt: timestamp('last_used_at'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('service_account_tokens_hash_uidx').on(table.tokenHash),
        index('service_account_tokens_service_account_id_idx').on(
            table.serviceAccountId
        ),
        index('service_account_tokens_active_idx')
            .on(table.serviceAccountId)
            .where(sql`${table.revokedAt} is null`),
    ]
)

export const serviceAccountMemberships = pgTable(
    'service_account_memberships',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceAccountId: uuid('service_account_id')
            .notNull()
            .references(() => serviceAccounts.id, { onDelete: 'cascade' }),
        scopeType: text('scope_type').notNull(),
        scopeId: text('scope_id').notNull(),
        role: text('role').notNull(),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('service_account_memberships_scope_uidx').on(
            table.serviceAccountId,
            table.scopeType,
            table.scopeId
        ),
        check(
            'service_account_memberships_scope_type_check',
            sql`${table.scopeType} in ('project', 'group', 'environment')`
        ),
    ]
)

export type ServiceAccountRow = typeof serviceAccounts.$inferSelect
export type NewServiceAccountRow = typeof serviceAccounts.$inferInsert
export type ServiceAccountTokenRow = typeof serviceAccountTokens.$inferSelect
export type NewServiceAccountTokenRow = typeof serviceAccountTokens.$inferInsert
export type ServiceAccountMembershipRow =
    typeof serviceAccountMemberships.$inferSelect
export type NewServiceAccountMembershipRow =
    typeof serviceAccountMemberships.$inferInsert
