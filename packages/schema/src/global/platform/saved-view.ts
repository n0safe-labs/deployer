import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'
import { projects } from '../project/deployment'

/**
 * Saved views: a named filter map for one console list screen (migration 0194).
 *
 * ── WHY THE VIEW IS A ROW, NOT A BROWSER BOOKMARK ───────────────────────────
 * The services screen already keeps views in `localStorage`
 * (`deployer.dashboard.services.views`): they die with the browser profile and
 * cannot be shared with a project. A persisted row follows the person (and,
 * for a project view, the project) across devices, and the server can say
 * honestly when a stored view no longer matches the screen it names
 * (`stale`/`staleKeys` in the BFF contract) instead of silently dropping the
 * keys it does not recognise.
 *
 * ── WHY THREE SCOPES, AND WHY THE OWNER COLUMNS ARE NULLABLE ────────────────
 * `user` views belong to one person across every project they can read;
 * `project` views belong to the project and are visible to everyone who can
 * read that project; `organization` views belong to the active tenant and are
 * visible to its members. The CHECK makes the three shapes the only shapes: a
 * project view names its project and no organization, an organization view
 * names its organization and no project, a user view names neither. `owner_id`
 * is the creator in all scopes (the user-scope owner, or who saved the shared
 * view) and is what the user-scope unique index keys on; the project and
 * organization indexes key on their scope column instead, so two collaborators
 * saving "Mine" under one shared scope collide on purpose rather than
 * shadowing each other.
 *
 * ── WHY `screen` IS PLAIN TEXT ──────────────────────────────────────────────
 * The screens the contract names (`services`, `releases`, `incidents`, `logs`,
 * `audit`) are a product list, and a future screen must be addable without an
 * enum rewrite. More importantly, a row whose screen left the registry must
 * still be readable so the API can report it stale (`stale=true` with every
 * stored key listed in `staleKeys`: an unknown screen has no allowed keys, so
 * none of its keys can be inside the set). A CHECK here naming the current
 * screens would make such a row unrepresentable (and block renames/deletes of
 * existing stale rows), so the check intentionally remains a length bound only.
 *
 * ── WHY THE NAME IS TRIMMED BY THE API AND CHECKED HERE ────────────────────
 * The partial unique indexes compare `name` exactly, so "  Mine  " and
 * "Mine" would be two views if a writer stored the padding. The BFF trims
 * and bounds the name (1–120 chars after trim); the CHECK is the backstop
 * that keeps an untrimmed or empty name out of the table entirely.
 *
 * ── WHY `filters` IS JSONB WITH A TYPED VALUE ───────────────────────────────
 * A filter map is the screen's URL grammar, which changes per screen and
 * over time; modelling each key as a column would make every new filter a
 * migration. The value type is the flat map the contract promises
 * (`string | string[] | number | boolean | null` per key): a nested object
 * would be a second grammar nobody reads.
 *
 * The ownership registry entry (`saved_views: bff`) and the platform barrel
 * export land with the integration snippet (see the D06 report), exactly as
 * `user_locale_preferences` did in B10.
 */

/** Who a saved view belongs to. Keep identical to the BFF contract's list. */
export type SavedViewScope = 'user' | 'project' | 'organization'

/** The flat filter map one view stores; identical to the BFF contract's type. */
export type SavedViewFilters = Record<
    string,
    string | string[] | number | boolean | null
>

export const savedViews = pgTable(
    'saved_views',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The creator: the owner for `user` scope, the saver for `project`. */
        ownerId: text('owner_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /**
         * The project a `project`-scope view belongs to; null for `user`
         * scope. The CHECK below keeps the two coherent.
         */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /**
         * The tenant an `organization`-scope view belongs to; null for `user`
         * and `project` scope. The CHECK below keeps the three shapes coherent.
         */
        organizationId: text('organization_id').references(
            () => organization.id,
            { onDelete: 'cascade' }
        ),
        scope: text('scope').$type<SavedViewScope>().notNull(),
        /** The list screen the view applies to; plain text, see the WHY block. */
        screen: text('screen').notNull(),
        /** Trimmed by the writer; unique per owner/project + screen. */
        name: text('name').notNull(),
        filters: jsonb('filters')
            .$type<SavedViewFilters>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('saved_views_owner_screen_name_uidx')
            .on(table.ownerId, table.screen, table.name)
            .where(sql`${table.scope} = 'user'`),
        uniqueIndex('saved_views_project_screen_name_uidx')
            .on(table.projectId, table.screen, table.name)
            .where(sql`${table.scope} = 'project'`),
        uniqueIndex('saved_views_organization_screen_name_uidx')
            .on(table.organizationId, table.screen, table.name)
            .where(sql`${table.scope} = 'organization'`),
        index('saved_views_owner_screen_idx').on(table.ownerId, table.screen),
        index('saved_views_project_screen_idx').on(
            table.projectId,
            table.screen
        ),
        index('saved_views_organization_screen_idx').on(
            table.organizationId,
            table.screen
        ),
        check(
            'saved_views_scope_check',
            sql`${table.scope} IN ('user', 'project', 'organization')`
        ),
        check(
            'saved_views_scope_project_check',
            sql`(${table.scope} = 'project' AND ${table.projectId} IS NOT NULL AND ${table.organizationId} IS NULL) OR (${table.scope} = 'organization' AND ${table.organizationId} IS NOT NULL AND ${table.projectId} IS NULL) OR (${table.scope} = 'user' AND ${table.projectId} IS NULL AND ${table.organizationId} IS NULL)`
        ),
        check(
            'saved_views_name_check',
            sql`char_length(btrim(${table.name})) > 0 AND char_length(${table.name}) <= 120`
        ),
        check(
            'saved_views_screen_check',
            sql`char_length(${table.screen}) > 0 AND char_length(${table.screen}) <= 64`
        ),
    ]
)

export type SavedViewRow = typeof savedViews.$inferSelect
export type NewSavedViewRow = typeof savedViews.$inferInsert
