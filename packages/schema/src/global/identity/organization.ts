import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

import { user } from './auth'

/**
 * Tenancy (`B01`): organizations, their members, invitations and role bindings.
 *
 * ── WHY THIS IS COMING BACK ─────────────────────────────────────────────────
 * Migrations 0029/0030 removed the old organization tables when the product was
 * single-tenant. Every project, service, environment and deployment then assumed
 * one owner. Tenancy re-introduces organizations as the outer boundary, but
 * additively: the tenant column lands on the existing rows with a backfill, and
 * the default organization keeps today's installation behaving exactly as it did.
 *
 * ── WHY SINGULAR TABLE NAMES ────────────────────────────────────────────────
 * The schema-boundary lint rule maps a camelCase export to its SQL table name
 * naively (`organizationMember` → `organization_member`). A plural export paired
 * with a singular table would silently bypass that ownership check, so the
 * export and the table name are deliberately the same word.
 *
 * ── WHY TEXT IDS AND CHECK CONSTRAINTS ──────────────────────────────────────
 * Identity and tenant ids are strings at every other boundary (Better Auth
 * `user.id`, JWT subjects), so text avoids a cast between the two. Roles are
 * text + CHECK rather than a Postgres enum: adding a role is then a normal
 * migration instead of an enum swap, and an unknown role fails at the row, not
 * at the type that every table shares.
 *
 * ── THE DEFAULT ORGANIZATION ────────────────────────────────────────────────
 * `DEFAULT_ORGANIZATION_ID` is the stable row migration 0119 seeds and the app
 * config key `tenant.default_organization_id` points at. Application code and
 * the migration test both read this constant, so they cannot disagree about the
 * id legacy rows were backfilled into.
 */
export const DEFAULT_ORGANIZATION_ID = '00000000-0000-0000-0000-000000000001'

/** The default tenant's slug; migration 0119 seeds the same value. */
export const DEFAULT_ORGANIZATION_SLUG = 'default'

export const organization = pgTable(
    'organization',
    {
        id: text('id').primaryKey(),
        name: text('name').notNull(),
        slug: text('slug').notNull(),
        logo: text('logo'),
        /** Free-form tenant annotations; never authorization input. */
        metadata: text('metadata'),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Marks the installation's fallback tenant. At most one row may be true. */
        isDefault: boolean('is_default').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('organization_slug_uidx').on(table.slug),
        uniqueIndex('organization_default_uidx')
            .on(table.isDefault)
            .where(sql`${table.isDefault}`),
    ]
)

/**
 * One person's membership in one organization.
 *
 * The platform `user.role` is NOT this role: a platform admin may be a `member`
 * of a tenant, and a tenant owner gets no platform privilege. The pair is unique
 * so a re-invite/backfill is an upsert rather than a second, ambiguous row.
 */
export const organizationMember = pgTable(
    'organization_member',
    {
        id: text('id').primaryKey(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        role: text('role').notNull().default('member'),
        /** Null for a migration backfill; kept nullable so deleting the inviter keeps the member. */
        invitedBy: text('invited_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        joinedAt: timestamp('joined_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('organization_member_org_user_uidx').on(
            table.organizationId,
            table.userId
        ),
        index('organization_member_org_idx').on(table.organizationId),
        index('organization_member_user_idx').on(table.userId),
        check(
            'organization_member_role_check',
            sql`${table.role} in ('owner', 'admin', 'member', 'viewer')`
        ),
    ]
)

/**
 * A pending invitation. The token is stored HASHED (the raw value is shown once),
 * and the role is the membership role the invitee gets on accept.
 *
 * `status` is a column, not a timestamp derivation: accepting/declining/revoking
 * is a single conditional UPDATE, and an expired invite can be marked without
 * pretending it was declined. Only one `pending` invitation per (organization,
 * email) — accepted/declined/revoked/expired rows remain as history.
 */
export const organizationInvitation = pgTable(
    'organization_invitation',
    {
        id: text('id').primaryKey(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        email: text('email').notNull(),
        role: text('role').notNull(),
        status: text('status').notNull().default('pending'),
        /** SHA-256 of the token. The token itself exists only in the create response. */
        tokenHash: text('token_hash').notNull().unique(),
        /** The inviter is kept NOT NULL: an invitation without an issuer is not an audit fact. */
        inviterId: text('inviter_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        acceptedBy: text('accepted_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        acceptedAt: timestamp('accepted_at', { withTimezone: true }),
        declinedAt: timestamp('declined_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('organization_invitation_pending_uidx')
            .on(table.organizationId, table.email)
            .where(sql`${table.status} = 'pending'`),
        index('organization_invitation_org_idx').on(table.organizationId),
        index('organization_invitation_email_idx').on(table.email),
        index('organization_invitation_expires_idx').on(table.expiresAt),
        check(
            'organization_invitation_role_check',
            sql`${table.role} in ('owner', 'admin', 'member', 'viewer')`
        ),
        check(
            'organization_invitation_status_check',
            sql`${table.status} in ('pending', 'accepted', 'declined', 'revoked', 'expired')`
        ),
    ]
)

/**
 * A role bound to a subject at a scope inside one organization.
 *
 * `subject_type` says what `subject_id` names (a user, a group or a service) and
 * `scope_type` says what `scope_id` names. An organization-wide binding has a
 * null `scope_id` and no other scope type may omit it (`scope_coherence_check`).
 * Postgres treats NULLs as distinct in a plain unique index, so the org-wide
 * duplicate guard is the partial unique index `organization_role_binding_org_wide_uidx`
 * (migration 0293).
 */
export const organizationRoleBinding = pgTable(
    'organization_role_binding',
    {
        id: text('id').primaryKey(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        subjectType: text('subject_type').notNull(),
        subjectId: text('subject_id').notNull(),
        role: text('role').notNull(),
        scopeType: text('scope_type').notNull().default('organization'),
        scopeId: text('scope_id'),
        grantedBy: text('granted_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('organization_role_binding_subject_uidx').on(
            table.organizationId,
            table.subjectType,
            table.subjectId,
            table.role,
            table.scopeType,
            table.scopeId
        ),
        uniqueIndex('organization_role_binding_org_wide_uidx')
            .on(
                table.organizationId,
                table.subjectType,
                table.subjectId,
                table.role,
                table.scopeType
            )
            .where(sql`${table.scopeId} IS NULL`),
        index('organization_role_binding_org_idx').on(table.organizationId),
        index('organization_role_binding_subject_idx').on(
            table.organizationId,
            table.subjectType,
            table.subjectId
        ),
        index('organization_role_binding_scope_idx').on(
            table.organizationId,
            table.scopeType,
            table.scopeId
        ),
        check(
            'organization_role_binding_subject_type_check',
            sql`${table.subjectType} in ('user', 'group', 'service')`
        ),
        check(
            'organization_role_binding_role_check',
            sql`${table.role} in ('owner', 'admin', 'member', 'viewer')`
        ),
        check(
            'organization_role_binding_scope_type_check',
            sql`${table.scopeType} in ('organization', 'project', 'environment', 'service')`
        ),
        check(
            'organization_role_binding_scope_coherence_check',
            sql`(${table.scopeType} = 'organization' AND ${table.scopeId} IS NULL) OR (${table.scopeType} <> 'organization' AND ${table.scopeId} IS NOT NULL)`
        ),
    ]
)

export type OrganizationRow = typeof organization.$inferSelect
export type OrganizationMemberRow = typeof organizationMember.$inferSelect
export type OrganizationInvitationRow =
    typeof organizationInvitation.$inferSelect
export type OrganizationRoleBindingRow =
    typeof organizationRoleBinding.$inferSelect
