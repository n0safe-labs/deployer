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

import { user } from './auth'

/**
 * The authorization core (`SEC-050`): roles, grants and policies.
 *
 * ── WHY THESE EXIST NEXT TO `roles` ─────────────────────────────────────────
 * `roles` is the interim projection the running `RoleCatalogueRefresher` reads (`AUTHZ-019`). The target model separates
 * three things it conflates: a ROLE (a named permission set, system or custom), a GRANT (who holds it, in which scope,
 * allow or deny, with a condition and an expiry), and a POLICY (a guardrail). They land additively so today's decisions
 * are unchanged until the snapshot path reads them; `roles` goes away with `SEC-086`.
 *
 * `authz_epoch` already exists in `authz-epoch.ts` and is deliberately NOT duplicated here.
 *
 * Identity is the only writer of all four; every other service reads the snapshot (`AUTHZ-019`, `table-ownership.ts`).
 */

export const authzRoles = pgTable(
    'authz_roles',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** A code-owned role is upserted on boot; a custom one lives only here and is editable. */
        kind: text('kind').$type<'system' | 'custom'>().notNull(),
        /** `platform`, `project`, `group`, `environment`, `service` or `node`. Scoped uniqueness: `viewer` exists twice. */
        scopeKind: text('scope_kind')
            .$type<
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | 'node'
            >()
            .notNull(),
        /** Catalog permission strings. Validated against the vocabulary where they are written, not by the column. */
        permissions: jsonb('permissions')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        /** Hash of name + scope + permissions: a deploy that changes a system role is a visible row change. */
        contentHash: text('content_hash').notNull(),
        /**
         * The one resource a role is bound to (`FEAT-112`), or null when it may be assigned at
         * any resource of its scope. Stored as text so a custom role is one row whatever the
         * resource kind is; the assignment's `scope_id` is the authoritative target.
         */
        resourceId: text('resource_id'),
        /**
         * Provenance only (`E06`): the slug of the template this role was cloned from, or
         * null when it was built by hand. `permissions` above remains the RESOLVED set the
         * editor submitted — the template slug records where the starting point came from,
         * it is never re-expanded at read time. Deliberately no FK: a code-fallback template
         * (see `fallbackTemplateViews`) may legitimately have no `authz_role_templates` row.
         */
        sourceTemplateSlug: text('source_template_slug'),
        /** Position in the platform hierarchy; a custom role is assigned below its creator. */
        rank: integer('rank').notNull().default(0),
        label: text('label'),
        description: text('description'),
        color: text('color'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('authz_roles_scope_name_idx').on(
            table.scopeKind,
            table.name
        ),
        // One name across scopes: the capability snapshot resolves a role by name.
        uniqueIndex('authz_roles_name_uidx').on(table.name),
        index('authz_roles_scope_resource_idx').on(
            table.scopeKind,
            table.resourceId
        ),
        index('authz_roles_kind_idx').on(table.kind),
        // A role with no permission is a legal placeholder for a custom role being drafted.
        check(
            'authz_roles_kind_check',
            sql`${table.kind} in ('system', 'custom')`
        ),
    ]
)

export const authzGrants = pgTable(
    'authz_grants',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /**
         * `organization` is an opaque future subject (`FEAT-112` asks for user/organization
         * assignments); this product has no organization table after migrations 0029/0030, so
         * such a grant is stored and listed but resolves nothing until a subject mapping lands.
         */
        subjectType: text('subject_type')
            .$type<'user' | 'organization' | 'group' | 'service' | 'system'>()
            .notNull(),
        subjectId: text('subject_id').notNull(),
        /** A role grant … */
        roleId: uuid('role_id').references(() => authzRoles.id, {
            onDelete: 'restrict',
        }),
        /** … XOR a direct permission grant. Exactly one is set; the CHECK below enforces it. */
        permissions: jsonb('permissions').$type<readonly string[]>(),
        /** A deny on the lineage wins over every allow (`SEC-053`). */
        effect: text('effect').$type<'allow' | 'deny'>().notNull(),
        /**
         * What `scopeId` names: `platform`, `project`, `group`, `environment`, `service`, `node`, or
         * `node_selector` (whose match lives in `scopeSelector`). Widened with `group` for the group
         * tree; the CHECK on the table accepts the same vocabulary.
         */
        scopeType: text('scope_type')
            .$type<
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | 'node'
                | 'node_selector'
            >()
            .notNull(),
        /** Null for `platform`; the id of the row the scope names otherwise. */
        scopeId: text('scope_id'),
        /** `node_selector` scopes hold their match here instead of a single id. */
        scopeSelector:
            jsonb('scope_selector').$type<Readonly<Record<string, unknown>>>(),
        /** A DFilter expression (`DEC-AUTH-21`), validated by its plugin where it is written. */
        condition: jsonb('condition').$type<unknown>(),
        /** Where the grant came from, so the seed and a manual edit are distinguishable in an audit. */
        source: text('source')
            .$type<
                | 'seed'
                | 'manual'
                | 'invite'
                | 'ownership'
                | 'elevation'
                | 'scim'
                | 'migration'
            >()
            .notNull(),
        grantedBy: text('granted_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Deterministic key a seed/migration writes so a second run is a no-op. Nullable for manual grants. */
        dedupeKey: text('dedupe_key'),
        notBefore: timestamp('not_before'),
        expiresAt: timestamp('expires_at'),
        revokedAt: timestamp('revoked_at'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        check(
            'authz_grants_role_xor_permissions',
            sql`num_nonnulls(${table.roleId}, ${table.permissions}) = 1`
        ),
        check(
            'authz_grants_effect_check',
            sql`${table.effect} in ('allow', 'deny')`
        ),
        uniqueIndex('authz_grants_dedupe_key_idx')
            .on(table.dedupeKey)
            .where(sql`${table.dedupeKey} is not null`),
        // The two reads that matter: "every live grant of this subject" and "every live grant on this scope".
        index('authz_grants_subject_live_idx')
            .on(table.subjectType, table.subjectId)
            .where(sql`${table.revokedAt} is null`),
        index('authz_grants_scope_live_idx')
            .on(table.scopeType, table.scopeId)
            .where(sql`${table.revokedAt} is null`),
        index('authz_grants_role_idx').on(table.roleId),
        index('authz_grants_role_live_idx')
            .on(table.roleId)
            .where(sql`${table.revokedAt} is null`),
    ]
)

export const authzPolicies = pgTable(
    'authz_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** How the guardrail applies during rollout: recorded, evaluated, or not evaluated at all. */
        mode: text('mode')
            .$type<'off' | 'shadow' | 'enforce'>()
            .notNull()
            .default('shadow'),
        effect: text('effect').$type<'deny' | 'require' | 'limit'>().notNull(),
        /** Lower runs first; deny beats require beats limit when several match (`SEC-069`). */
        priority: integer('priority').notNull().default(100),
        /** What the guardrail matches: permission pattern, scope kind, risk tier. */
        match: jsonb('match')
            .$type<Readonly<Record<string, unknown>>>()
            .notNull(),
        /** DFilter over the request facts (`DEC-AUTH-21`). */
        condition: jsonb('condition').$type<unknown>(),
        /** `require`'s extra proofs (fresh TOTP, second approver), as typed tag + args. */
        requirements: jsonb('requirements').$type<unknown>(),
        /** `limit`'s ceiling, e.g. a token's permission subset. */
        limit: jsonb('limit').$type<unknown>(),
        /** A policy the product ships with; an operator may not delete it, only change its mode. */
        builtin: boolean('builtin').notNull().default(false),
        enabled: boolean('enabled').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        check(
            'authz_policies_mode_check',
            sql`${table.mode} in ('off', 'shadow', 'enforce')`
        ),
        check(
            'authz_policies_effect_check',
            sql`${table.effect} in ('deny', 'require', 'limit')`
        ),
        index('authz_policies_priority_idx').on(table.enabled, table.priority),
    ]
)

/**
 * The C01 additions, re-exported here so the existing identity barrel
 * (`./index.ts`) needs no edit: `export * from './authz'` reaches all three.
 *
 * - `authz-grant-conditions`: the typed condition of one grant.
 * - `authz-role-templates`: the role editor's named starting points.
 * - `authz-decisions`: the bounded decision log.
 */
export * from './authz-grant-conditions'
export * from './authz-role-templates'
export * from './authz-decisions'
