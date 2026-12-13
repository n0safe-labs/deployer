import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { groups } from '../project/group'

/**
 * Public status pages: the page, its shown components, the incidents it
 * publishes, the append-only incident update ledger, subscribers and the
 * per-subscriber delivery ledger (migration 0173).
 *
 * ── WHY THE BFF OWNS THESE ROWS ─────────────────────────────────────────────
 * A status page is a console composition: it projects a group's services,
 * folds their incidents into a public timeline and notifies subscribers.
 * The service and incident ledgers stay with their owners (project and
 * identity respectively); this module is the public renderer and the only
 * writer, the same precedent as `incident_postmortems` (migration 0145).
 * The ownership registry entry (`owner: bff`) is applied at integration.
 *
 * ── WHY ONE PAGE PER ROOT GROUP, WITH A TENANT-UNIQUE SLUG ─────────────────
 * The page is a projection of exactly one top-level group (`root_group_id`
 * is unique and cascades), so deleting the group deletes its public face —
 * a page outliving its group would publish components that no longer exist.
 * The `slug` is the public URL segment: `[a-z0-9-]` only, never empty, at
 * most 63 characters (one DNS label), unique per tenant because the public
 * address is `/status/<organization>/<slug>`. `is_enabled` defaults false:
 * a page is drafted before it is published, and disabling hides it without
 * deleting its incidents or subscribers.
 *
 * ── WHY `service_id` IS A SOFT REFERENCE ────────────────────────────────────
 * Services are owned by the project tier. A component row carries the
 * service id with no FK: deleting an unshown service must not cascade the
 * page's ordering away, and a component may be hidden (`is_shown`) or
 * renamed (`display_name`) without touching the project aggregate. The
 * renderer resolves the live service name when `display_name` is null.
 *
 * ── WHY INCIDENTS CARRY A STABLE `incident_key` ─────────────────────────────
 * Public incidents are folded from owned ledgers, not owned here (the same
 * reason `incident_postmortems.incident_id` is a public id, not an FK).
 * `incident_key` (`service:<uuid>`) is that fold's stable identity, indexed
 * on its own because a reader asks "what did the page publish about this
 * service?" without knowing the page row. `status_page_incident_updates`
 * repeats the key for the same reason and makes `incident_id` nullable:
 * an update can arrive for a key whose incident row has not been folded
 * yet, and key-only updates survive an incident row being re-folded.
 *
 * ── WHY UPDATES ARE AN APPEND-ONLY LEDGER ───────────────────────────────────
 * A public incident timeline is evidence: correcting history means posting
 * a new update, never editing the old one. The table therefore has no
 * `updated_at` and no `row_version`, and its `kind` includes `note` for
 * updates that change no state. `author_user_id` is plain text, not an FK:
 * an author may be automation acting for a service, which has no user row.
 *
 * ── WHY SUBSCRIBER TOKENS ARE HASHES ONLY ───────────────────────────────────
 * Confirmation and unsubscribe links carry a secret in the URL; storing the
 * hash (`confirm_token_hash`, `unsubscribe_token_hash`) means a leaked
 * database cannot be used to confirm or unsubscribe anyone. The unsubscribe
 * hash is globally unique so an unsubscribe link resolves to one subscriber
 * without knowing its page. Confirmation expires (`confirm_expires_at`).
 *
 * ── WHY DELIVERIES ARE THEIR OWN LEDGER ─────────────────────────────────────
 * A subscriber row says who may be told; a delivery row says who was told,
 * when, and what the endpoint answered. `incident_update_id` is SET NULL so
 * delivery evidence survives an update purge. Attempts are rows, never a
 * counter, so the retry history that explains a missing notification is
 * still there to read.
 *
 * ── WHY TEXT + CHECK, AND WHERE `row_version` APPLIES ───────────────────────
 * The status/severity/channel vocabularies are part of the public contract.
 * A native enum would make every added state a type rewrite locking each
 * reader; the CHECK keeps the database honest while callers stay typed.
 * `row_version` guards the two human-edited documents (the page and its
 * incidents): two editors saving one page must not silently overwrite. The
 * ledger tables (updates, deliveries) are append-only and carry none.
 * `organization_id` is plain text with no FK, the `feature_flags`
 * precedent: the writer stamps the tenant it already proved.
 */

/** Incident lifecycle as published on the page. */
export type StatusPageIncidentStatus =
    'investigating' | 'identified' | 'monitoring' | 'resolved'

/** `blocking` fails the page's overall status; `action` degrades it. */
export type StatusPageIncidentSeverity = 'blocking' | 'action'

/** One entry in the public timeline; `note` changes no incident state. */
export type StatusPageIncidentUpdateKind =
    'investigating' | 'identified' | 'monitoring' | 'resolved' | 'note'

export type StatusPageSubscriberChannel = 'email' | 'webhook'

export type StatusPageSubscriberStatus =
    'pending' | 'confirmed' | 'unsubscribed'

/**
 * The page itself: one per root group, addressed by a tenant-unique slug.
 * `title`/`message`/`description` default empty so a drafted page is a real
 * row before anyone has written its copy.
 */
export const statusPages = pgTable(
    'status_pages',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Plain text, no FK (see the WHY block). */
        organizationId: text('organization_id').notNull(),
        /** The root group this page projects; one page per group. */
        rootGroupId: uuid('root_group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        /** Public URL segment: `^[a-z0-9]+(?:-[a-z0-9]+)*$`, at most 63 chars. */
        slug: text('slug').notNull(),
        title: text('title').notNull().default(''),
        /** The headline shown while an incident is open. */
        message: text('message').notNull().default(''),
        description: text('description').notNull().default(''),
        /** False until published; disabling hides the page, deleting nothing. */
        isEnabled: boolean('is_enabled').notNull().default(false),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('status_pages_org_slug_uidx').on(
            table.organizationId,
            table.slug
        ),
        uniqueIndex('status_pages_root_group_uidx').on(table.rootGroupId),
        index('status_pages_org_idx').on(table.organizationId),
        check(
            'status_pages_slug_check',
            sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(${table.slug}) <= 63`
        ),
        check('status_pages_row_version_check', sql`${table.rowVersion} >= 1`),
    ]
)

/**
 * One service shown on the page, in `sort_order`.
 *
 * `service_id` is a soft reference (no FK): services are project-owned and
 * a component must survive the service being renamed, hidden or deleted
 * upstream — the page hides it (`is_shown`) instead of cascading it away.
 */
export const statusPageComponents = pgTable(
    'status_page_components',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        /** Soft reference to the project-owned service; deliberately no FK. */
        serviceId: uuid('service_id').notNull(),
        /** Public label override; null renders the service's own name. */
        displayName: text('display_name'),
        sortOrder: integer('sort_order').notNull().default(0),
        isShown: boolean('is_shown').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('status_page_components_page_service_uidx').on(
            table.statusPageId,
            table.serviceId
        ),
        index('status_page_components_page_sort_idx').on(
            table.statusPageId,
            table.sortOrder
        ),
    ]
)

/**
 * One incident as the page publishes it, folded from the owned ledgers and
 * keyed by the stable `incident_key` (`service:<uuid>`).
 */
export const statusPageIncidents = pgTable(
    'status_page_incidents',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        /** Stable public identity of the folded incident. */
        incidentKey: text('incident_key').notNull(),
        title: text('title').notNull(),
        status: text('status').$type<StatusPageIncidentStatus>().notNull(),
        severity: text('severity')
            .$type<StatusPageIncidentSeverity>()
            .notNull()
            .default('action'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('status_page_incidents_page_status_idx').on(
            table.statusPageId,
            table.status
        ),
        index('status_page_incidents_incident_key_idx').on(table.incidentKey),
        check(
            'status_page_incidents_status_check',
            sql`${table.status} IN ('investigating', 'identified', 'monitoring', 'resolved')`
        ),
        check(
            'status_page_incidents_severity_check',
            sql`${table.severity} IN ('blocking', 'action')`
        ),
        check(
            'status_page_incidents_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

/**
 * The append-only public timeline of one incident.
 *
 * `incident_id` is nullable and cascades when present: an update may be
 * recorded for an `incident_key` before its incident row is folded, and
 * such key-only rows survive a re-fold. There is deliberately no
 * `updated_at`: a correction is a new row, never an edit.
 */
export const statusPageIncidentUpdates = pgTable(
    'status_page_incident_updates',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        /** The folded incident, when one exists yet; null = key-only update. */
        incidentId: uuid('incident_id').references(
            () => statusPageIncidents.id,
            { onDelete: 'cascade' }
        ),
        incidentKey: text('incident_key').notNull(),
        kind: text('kind').$type<StatusPageIncidentUpdateKind>().notNull(),
        body: text('body').notNull(),
        /** Plain text, no FK: the author may be automation, not only a user. */
        authorUserId: text('author_user_id').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('status_page_incident_updates_page_created_idx').on(
            table.statusPageId,
            table.createdAt.desc()
        ),
        index('status_page_incident_updates_key_created_idx').on(
            table.incidentKey,
            table.createdAt
        ),
        check(
            'status_page_incident_updates_kind_check',
            sql`${table.kind} IN ('investigating', 'identified', 'monitoring', 'resolved', 'note')`
        ),
    ]
)

/**
 * One subscription to a page: an email address or a webhook endpoint.
 *
 * Only token HASHES are stored. The unsubscribe hash is globally unique so
 * an unsubscribe link resolves without knowing its page; confirmation
 * expires instead of lingering as a valid credential.
 */
export const statusPageSubscribers = pgTable(
    'status_page_subscribers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        channel: text('channel').$type<StatusPageSubscriberChannel>().notNull(),
        /** Email address, or the webhook URL for the `webhook` channel. */
        address: text('address').notNull(),
        status: text('status')
            .$type<StatusPageSubscriberStatus>()
            .notNull()
            .default('pending'),
        confirmTokenHash: text('confirm_token_hash').notNull(),
        unsubscribeTokenHash: text('unsubscribe_token_hash').notNull(),
        confirmExpiresAt: timestamp('confirm_expires_at', {
            withTimezone: true,
        }).notNull(),
        confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
        unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('status_page_subscribers_page_channel_address_uidx').on(
            table.statusPageId,
            table.channel,
            table.address
        ),
        uniqueIndex('status_page_subscribers_unsubscribe_token_uidx').on(
            table.unsubscribeTokenHash
        ),
        index('status_page_subscribers_confirm_token_idx').on(
            table.confirmTokenHash
        ),
        index('status_page_subscribers_page_status_idx').on(
            table.statusPageId,
            table.status
        ),
        check(
            'status_page_subscribers_channel_check',
            sql`${table.channel} IN ('email', 'webhook')`
        ),
        check(
            'status_page_subscribers_status_check',
            sql`${table.status} IN ('pending', 'confirmed', 'unsubscribed')`
        ),
    ]
)

/**
 * One delivery attempt to one subscriber for one incident update.
 *
 * `incident_update_id` is SET NULL so the evidence of an attempt survives
 * the update being purged; the attempt number, response status and error
 * are recorded per row, never folded into a counter.
 */
export const statusPageDeliveries = pgTable(
    'status_page_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        subscriberId: uuid('subscriber_id')
            .notNull()
            .references(() => statusPageSubscribers.id, {
                onDelete: 'cascade',
            }),
        incidentUpdateId: uuid('incident_update_id').references(
            () => statusPageIncidentUpdates.id,
            { onDelete: 'set null' }
        ),
        attempt: integer('attempt').notNull().default(1),
        responseStatus: integer('response_status'),
        error: text('error'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('status_page_deliveries_subscriber_created_idx').on(
            table.subscriberId,
            table.createdAt.desc()
        ),
    ]
)

export type StatusPageRow = typeof statusPages.$inferSelect
export type StatusPageInsert = typeof statusPages.$inferInsert
export type StatusPageComponentRow = typeof statusPageComponents.$inferSelect
export type StatusPageComponentInsert = typeof statusPageComponents.$inferInsert
export type StatusPageIncidentRow = typeof statusPageIncidents.$inferSelect
export type StatusPageIncidentInsert = typeof statusPageIncidents.$inferInsert
export type StatusPageIncidentUpdateRow =
    typeof statusPageIncidentUpdates.$inferSelect
export type StatusPageIncidentUpdateInsert =
    typeof statusPageIncidentUpdates.$inferInsert
export type StatusPageSubscriberRow = typeof statusPageSubscribers.$inferSelect
export type StatusPageSubscriberInsert =
    typeof statusPageSubscribers.$inferInsert
export type StatusPageDeliveryRow = typeof statusPageDeliveries.$inferSelect
export type StatusPageDeliveryInsert = typeof statusPageDeliveries.$inferInsert
