import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

import { projects } from './deployment'

/**
 * THE PER-PROJECT ACTIVITY FEED (D05, migration 0192).
 *
 * ── WHY A STORED FEED AND NOT A DERIVED ONE ─────────────────────────────────
 * The events a project screen narrates (a deployment started, a member was
 * added, a comment was posted) live in four different owners' tables, most of
 * them pruned or mutable. Deriving the feed on each read would run that
 * fan-out per page view and lose every event whose source row moved on. One
 * append-only row per fact, written by the owning action through
 * `activity.record`, is one bounded query and a feed that stays true after
 * the deployment that caused it is gone.
 *
 * ── WHY `kind` IS OPEN TEXT, WITH THE CONTRACT AS VALIDATOR ────────────────
 * New waves add event kinds (`deployment_started` arrived with the feed
 * itself). A Postgres enum would make each addition a type-rewrite migration,
 * and a DB check would reject a new kind until the migration landed — the
 * writer and the reader would be deployed in lockstep for no benefit. The
 * column is `text`; the contract's bounded string schema is the validator and
 * {@link projectActivityKinds} is the documented vocabulary writers use. A
 * kind nobody lists still renders (label + href), so it fails soft at the
 * screen instead of failing the write.
 *
 * ── WHY `resource_kind` IS A CLOSED CHECK ───────────────────────────────────
 * Unlike `kind`, the resource vocabulary is the set of things a project owns
 * and navigation knows how to open; a typo there is a broken link, not a new
 * feature. So it carries a check (same reasoning as `severity` in
 * `attention_items`: where the vocabulary is the whole point, say it in the DB).
 *
 * ── WHY `href` AND `resource_label` ARE STORED ──────────────────────────────
 * The link is written when the event happens, by the service that knows the
 * route. A deployment pruned a month later has no row left to derive a target
 * from, but the feed entry must still open the screen that explains it — the
 * stored `href` is that stable target, and the copied label is what the entry
 * reads when the resource itself has a new name or no longer exists.
 *
 * ── WHY `actor_kind` BESIDES `actor_id` ─────────────────────────────────────
 * `null` actor means "the system did it", but a bare nullable FK cannot say
 * whether null means system or a deleted account (`set null` below). The
 * discriminant keeps the two apart: `system` rows are scheduler/webhook
 * facts; `user` rows always name the person (check below).
 *
 * ── WHY `metadata` IS JSONB WITH A `{}` DEFAULT ─────────────────────────────
 * Writers record the small facts their screen needs (from/to versions, a
 * member's role) without a migration per fact. The column name and type match
 * the neighbouring project tables' `metadata` jsonb columns; the contract
 * bounds it to a JSON object so a writer cannot smuggle a payload here.
 */

/**
 * The event kinds the feed's writers use today. Documented vocabulary, NOT a
 * DB constraint (see the header): a writer may add a kind by recording it;
 * listing it here is how the next reader learns it exists.
 *
 * Only kinds produced by actions this bundle (or its neighbours) own are
 * listed — `comment_posted` is written by the comments writer, the rest by
 * the owning services through `activity.record`.
 */
export const projectActivityKinds = [
    'deployment_started',
    'deployment_finished',
    'service_created',
    'service_deleted',
    'config_applied',
    'member_added',
    'comment_posted',
    'release_created',
] as const
export type ProjectActivityKind = (typeof projectActivityKinds)[number]

/** What a feed entry points at. Closed vocabulary: the DB check enforces it. */
export const projectActivityResourceKinds = [
    'project',
    'service',
    'release',
    'incident',
    'deployment',
    'environment',
] as const
export type ProjectActivityResourceKind =
    (typeof projectActivityResourceKinds)[number]

/** Who acted: a person, or the platform itself. */
export const projectActivityActorKinds = ['user', 'system'] as const
export type ProjectActivityActorKind =
    (typeof projectActivityActorKinds)[number]

export const projectActivityEvents = pgTable(
    'project_activity_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary; also stamped explicitly because feeds cross owners. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        /**
         * The person who acted; null for a `system` row, or after the account
         * was deleted (`set null` — the historical fact survives the person).
         */
        actorId: text('actor_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        actorKind: text('actor_kind')
            .$type<ProjectActivityActorKind>()
            .notNull(),
        /** Open vocabulary (see header); the contract bounds its shape. */
        kind: text('kind').notNull(),
        resourceKind: text('resource_kind')
            .$type<ProjectActivityResourceKind>()
            .notNull(),
        /** Subject id as text (uuid-as-text, incident id for incidents). */
        resourceId: text('resource_id').notNull(),
        /** Display name copied at write time; null when the writer has none. */
        resourceLabel: text('resource_label'),
        /** Stable dashboard link, stored per the header's reasoning. */
        href: text('href').notNull(),
        /** One-line human detail ("deployed v1.4.0 to production"). */
        detail: text('detail'),
        /** Writer facts behind the line; `{}` when the writer recorded none. */
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default({})
            .notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        check(
            'project_activity_events_actor_kind_check',
            sql`${table.actorKind} in ('user', 'system')`
        ),
        check(
            'project_activity_events_resource_kind_check',
            sql`${table.resourceKind} in ('project', 'service', 'release', 'incident', 'deployment', 'environment')`
        ),
        // A user act always names the user; only the system may be anonymous.
        check(
            'project_activity_events_actor_check',
            sql`${table.actorKind} = 'system' or ${table.actorId} is not null`
        ),
        // The feed read: one project's newest facts first.
        index('project_activity_events_project_created_idx').on(
            table.projectId,
            table.createdAt.desc()
        ),
        // The filtered feed read (kind tabs/filters) for one project.
        index('project_activity_events_project_kind_created_idx').on(
            table.projectId,
            table.kind,
            table.createdAt.desc()
        ),
        // "Everything this person did" across their projects.
        index('project_activity_events_actor_created_idx').on(
            table.actorId,
            table.createdAt.desc()
        ),
    ]
)

export type ProjectActivityEventRow = typeof projectActivityEvents.$inferSelect
export type NewProjectActivityEventRow =
    typeof projectActivityEvents.$inferInsert
