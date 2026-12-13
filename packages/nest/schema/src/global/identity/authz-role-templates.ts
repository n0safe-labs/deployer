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

/**
 * The role editor's starting points (`AUTHZ-040`, `AUTHZ-041`).
 *
 * A template is a NAMED, versioned permission set an operator clones into a custom
 * role. The system templates are seeded from `SYSTEM_ROLES_TABLE`, so the picker and
 * the code declaration cannot disagree; a future product template is a row with
 * `kind = 'custom'` and is edited here rather than in code.
 *
 * ── WHY A SEPARATE TABLE FROM `authz_roles` ────────────────────────────────
 * A template is not assignable: nothing may point a grant at it, and cloning it must
 * not create a second live system role. Keeping it out of `authz_roles` means the
 * role writer's "system rows are immutable" rule stays true, while the editor still
 * has a stable slug to diff against.
 *
 * `base_role_slug` is the clone-from role for a template; the seeded system templates
 * set it to null because they ARE the base. `version` is reserved for a future template
 * edit history; the seed upsert leaves it untouched so a restart is not a version bump.
 */
export type AuthzRoleTemplateKind = 'system' | 'custom'
export type AuthzRoleTemplateScope =
    'platform' | 'project' | 'group' | 'environment' | 'service' | 'node'

export const authzRoleTemplates = pgTable(
    'authz_role_templates',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Stable, unique handle the editor routes on (`/role-templates/{slug}/diff`). */
        slug: text('slug').notNull(),
        name: text('name').notNull(),
        label: text('label').notNull(),
        description: text('description'),
        scopeKind: text('scope_kind').$type<AuthzRoleTemplateScope>().notNull(),
        /** The role this template is a subset of, when it is a clone. */
        baseRoleSlug: text('base_role_slug'),
        /** Sort within a scope: system roles keep their declared rank. */
        rank: integer('rank').notNull().default(0),
        /** Catalog permission strings; validated where they are written. */
        permissions: jsonb('permissions')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        kind: text('kind')
            .$type<AuthzRoleTemplateKind>()
            .notNull()
            .default('system'),
        version: integer('version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('authz_role_templates_slug_key').on(table.slug),
        index('authz_role_templates_scope_kind_idx').on(
            table.scopeKind,
            table.kind
        ),
        check(
            'authz_role_templates_kind_check',
            sql`${table.kind} in ('system', 'custom')`
        ),
        check(
            'authz_role_templates_scope_kind_check',
            sql`${table.scopeKind} in ('platform', 'project', 'group', 'environment', 'service', 'node')`
        ),
    ]
)

export type AuthzRoleTemplateRow = typeof authzRoleTemplates.$inferSelect
export type AuthzRoleTemplateInsert = typeof authzRoleTemplates.$inferInsert
