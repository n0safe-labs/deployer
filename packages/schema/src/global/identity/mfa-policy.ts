import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * One platform row (`id = 'platform'`, `organization_id` NULL) plus one row per
 * organization (`id = 'org:<organizationId>'`, `organization_id` set). The
 * requirement is a property of the platform, not of a person, and a per-role list
 * keeps the common case ("admins must use a passkey") a column rather than a
 * second table. `roles` empty means every platform role; `projects` empty means
 * every project.
 *
 * `factor` is one of `totp`, `passkey`, `either`. A passkey satisfies every value;
 * a TOTP code never satisfies `passkey`. The reader (`loadRoleCatalogue`) installs
 * this beside the role snapshot so a decision cannot enforce a requirement against
 * a role that no longer exists.
 */
export const authMfaPolicy = pgTable(
    'auth_mfa_policy',
    {
        id: text('id').primaryKey().default('platform'),
        /** Organization scope; NULL on the platform singleton. FK lives in SQL. */
        organizationId: text('organization_id'),
        enabled: boolean('enabled').notNull().default(false),
        /** `totp` | `passkey` | `either`; validated by the identity service and the migration's CHECK. */
        factor: text('factor').notNull().default('either'),
        /** Platform role names the requirement applies to. Empty means every role. */
        roles: jsonb('roles').$type<string[]>().notNull().default([]),
        /** Project ids the requirement is scoped to. Empty means every project. */
        projects: jsonb('projects').$type<string[]>().notNull().default([]),
        updatedBy: text('updated_by'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('auth_mfa_policy_organization_id_idx').on(table.organizationId),
        uniqueIndex('auth_mfa_policy_organization_uidx')
            .on(table.organizationId)
            .where(sql`${table.organizationId} is not null`),
    ]
)

export type AuthMfaPolicyRow = typeof authMfaPolicy.$inferSelect
export type NewAuthMfaPolicyRow = typeof authMfaPolicy.$inferInsert
