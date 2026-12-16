import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from './auth'
import { organization } from './organization'

/**
 * SCIM 2.0 provisioning (`SEC-081`).
 *
 * SCIM is how the customer's IdP creates, updates and deactivates accounts and groups without an administrator typing
 * them. The identity service answers `/scim/v2/...`; these tables are its ledger.
 *
 * ── TENANT SCOPE ────────────────────────────────────────────────────────────
 * A SCIM token, user mapping and group may belong to one organization (`organization_id`). A NULL value is the legacy
 * platform scope: existing tokens keep provisioning the same rows they did before tenancy, while an organization-scoped
 * token only sees and mutates its own rows. ExternalId uniqueness is therefore per tenant (plus the legacy NULL scope)
 * instead of global, so two organizations may independently use the same IdP id.
 *
 * ── TOKENS ARE HASHED ───────────────────────────────────────────────────────
 * A SCIM bearer token is a machine credential with a long life. Only its SHA-256 is stored, the raw value is shown once
 * at creation, and comparison is constant-time. Revocation is a timestamp, so the audit trail keeps the token row.
 *
 * ── USERS ARE DEACTIVATED, NOT DELETED ──────────────────────────────────────
 * `scim_users` maps the IdP's `externalId` and `userName` onto a local account. A SCIM DELETE bans the account and marks
 * the mapping inactive: deleting the `user` row would cascade away sessions, API keys and audit references, and an IdP
 * that retries a delete (routine in SCIM) must find a stable row rather than a 404.
 */
export const scimTokens = pgTable(
    'scim_tokens',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** SHA-256 of the bearer token. The token itself is shown exactly once. */
        tokenHash: text('token_hash').notNull(),
        /** Tenant scope of this token; NULL is the legacy platform scope. */
        organizationId: text('organization_id').references(
            () => organization.id,
            { onDelete: 'cascade' }
        ),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        lastUsedAt: timestamp('last_used_at'),
        revokedAt: timestamp('revoked_at'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('scim_tokens_hash_idx').on(table.tokenHash),
        index('scim_tokens_organization_id_idx').on(table.organizationId),
    ]
)

export const scimUsers = pgTable(
    'scim_users',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** Tenant scope of this mapping; NULL is the legacy platform scope. */
        organizationId: text('organization_id').references(
            () => organization.id,
            { onDelete: 'cascade' }
        ),
        /** The IdP's stable id. Unique per tenant scope when present; SCIM allows omitting it. */
        externalId: text('external_id'),
        userName: text('user_name').notNull(),
        active: boolean('active').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('scim_users_user_id_idx').on(table.userId),
        uniqueIndex('scim_users_org_external_id_uidx')
            .on(table.organizationId, table.externalId)
            .where(
                sql`${table.organizationId} is not null and ${table.externalId} is not null`
            ),
        uniqueIndex('scim_users_legacy_external_id_uidx')
            .on(table.externalId)
            .where(
                sql`${table.organizationId} is null and ${table.externalId} is not null`
            ),
        index('scim_users_organization_id_idx').on(table.organizationId),
        index('scim_users_user_name_idx').on(table.userName),
        index('scim_users_org_user_name_idx').on(
            table.organizationId,
            table.userName
        ),
    ]
)

/**
 * A SCIM group and the role it grants.
 *
 * The IdP knows groups; the platform knows roles. For a legacy platform-scoped group `role` is a platform authz role
 * bridged through `authz_grants` (source `scim`); for an organization-scoped group `role` is an organization role
 * (`owner`/`admin`/`member`/`viewer`) synced to `organization_role_binding` with the group as subject. A group without
 * a role is still a valid SCIM group and simply carries membership.
 */
export const scimGroups = pgTable(
    'scim_groups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant scope of this group; NULL is the legacy platform scope. */
        organizationId: text('organization_id').references(
            () => organization.id,
            { onDelete: 'cascade' }
        ),
        displayName: text('display_name').notNull(),
        externalId: text('external_id'),
        /** The role this group grants (platform role for legacy rows, organization role for tenant rows). */
        role: text('role'),
        /** Local user ids, kept in the SCIM payload's order for a faithful read. */
        members: jsonb('members')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('scim_groups_display_name_idx').on(table.displayName),
        uniqueIndex('scim_groups_org_external_id_uidx')
            .on(table.organizationId, table.externalId)
            .where(
                sql`${table.organizationId} is not null and ${table.externalId} is not null`
            ),
        uniqueIndex('scim_groups_legacy_external_id_uidx')
            .on(table.externalId)
            .where(
                sql`${table.organizationId} is null and ${table.externalId} is not null`
            ),
        index('scim_groups_organization_id_idx').on(table.organizationId),
        index('scim_groups_org_display_name_idx').on(
            table.organizationId,
            table.displayName
        ),
    ]
)

export type ScimTokenRow = typeof scimTokens.$inferSelect
export type ScimUserRow = typeof scimUsers.$inferSelect
export type ScimGroupRow = typeof scimGroups.$inferSelect
