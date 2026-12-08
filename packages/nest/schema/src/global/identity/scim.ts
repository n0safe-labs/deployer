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

/**
 * SCIM 2.0 provisioning (`SEC-081`).
 *
 * SCIM is how the customer's IdP creates, updates and deactivates accounts and groups without an administrator typing
 * them. The identity service answers `/scim/v2/...`; these tables are its ledger.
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
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        lastUsedAt: timestamp('last_used_at'),
        revokedAt: timestamp('revoked_at'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [uniqueIndex('scim_tokens_hash_idx').on(table.tokenHash)]
)

export const scimUsers = pgTable(
    'scim_users',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** The IdP's stable id. Unique when present; SCIM allows omitting it. */
        externalId: text('external_id'),
        userName: text('user_name').notNull(),
        active: boolean('active').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('scim_users_user_id_idx').on(table.userId),
        uniqueIndex('scim_users_external_id_idx').on(table.externalId),
        index('scim_users_user_name_idx').on(table.userName),
    ]
)

/**
 * A SCIM group and the platform role it grants.
 *
 * The IdP knows groups; the platform knows roles. `role` is the bridge: a group with a role grants it to every member
 * through `authz_grants` (source `scim`), so removing somebody from the IdP group revokes the grant without touching the
 * account. A group without a role is still a valid SCIM group and simply carries membership.
 */
export const scimGroups = pgTable(
    'scim_groups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        displayName: text('display_name').notNull(),
        externalId: text('external_id'),
        /** The platform role this group grants, or null for a membership-only group. */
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
        uniqueIndex('scim_groups_external_id_idx').on(table.externalId),
    ]
)

export type ScimTokenRow = typeof scimTokens.$inferSelect
export type ScimUserRow = typeof scimUsers.$inferSelect
export type ScimGroupRow = typeof scimGroups.$inferSelect
