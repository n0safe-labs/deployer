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

import {
    type StatusPageSubscriberChannel,
    statusPageSubscribers,
    statusPages,
} from './status-page'

/**
 * Status-page subscriber administration (H10 F3, migration 0365).
 *
 * The public subscription tables stay in `status-page.ts`; this file only adds
 * the two operator-side facts those rows cannot carry:
 *
 * ── SUPPRESSIONS ────────────────────────────────────────────────────────────
 * A suppression blocks an address from subscribing, confirming or receiving
 * incident updates until an operator lifts it. The row is keyed by the page,
 * the channel and the SHA-256 of the normalized address — the same hash the
 * subscriber row resolves to — and stores only a masked hint, never the raw
 * email or webhook URL. The unique index makes a repeated suppress an upsert
 * rather than a second fact.
 *
 * ── ADMIN EVENTS ────────────────────────────────────────────────────────────
 * Every administrative action (verify, remove, resend, suppress, unsuppress)
 * appends a row here. The subscriber FK is SET NULL so the ledger survives the
 * subscriber being removed by a later retention pass; the page FK cascades so
 * deleting the page deletes its ledger. `detail` is bounded JSONB and never
 * carries a token or email body. Like the incident-update ledger there is no
 * `updated_at`: history is appended, never rewritten.
 */

/** Actions the subscriber administration ledger records. */
export type StatusPageSubscriberAdminAction =
    'verify' | 'remove' | 'resend_confirmation' | 'suppress' | 'unsuppress'

/**
 * One suppressed address on one page. `address_hash` is the SHA-256 of the
 * normalized address; `address_hint` is display-safe (masked email or the
 * webhook origin without path/query/credentials).
 */
export const statusPageSubscriberSuppressions = pgTable(
    'status_page_subscriber_suppressions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        channel: text('channel').$type<StatusPageSubscriberChannel>().notNull(),
        /** SHA-256 hex of the normalized address; never the raw address. */
        addressHash: text('address_hash').notNull(),
        /** Masked email or webhook host only; sufficient for an operator to identify it. */
        addressHint: text('address_hint').notNull(),
        reason: text('reason').notNull().default(''),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'status_page_subscriber_suppressions_page_channel_hash_uidx'
        ).on(table.statusPageId, table.channel, table.addressHash),
        index('status_page_subscriber_suppressions_page_created_idx').on(
            table.statusPageId,
            table.createdAt.desc()
        ),
        check(
            'status_page_subscriber_suppressions_channel_check',
            sql`${table.channel} IN ('email', 'webhook')`
        ),
        check(
            'status_page_subscriber_suppressions_address_hash_check',
            sql`${table.addressHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'status_page_subscriber_suppressions_reason_check',
            sql`char_length(${table.reason}) <= 500`
        ),
    ]
)

/**
 * Append-only administrative action ledger for status-page subscribers.
 *
 * `subscriber_id` is nullable and SET NULL so a future subscriber purge keeps
 * the action history; `status_page_id` cascades with its page.
 */
export const statusPageSubscriberAdminEvents = pgTable(
    'status_page_subscriber_admin_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        statusPageId: uuid('status_page_id')
            .notNull()
            .references(() => statusPages.id, { onDelete: 'cascade' }),
        subscriberId: uuid('subscriber_id').references(
            () => statusPageSubscribers.id,
            { onDelete: 'set null' }
        ),
        action: text('action')
            .$type<StatusPageSubscriberAdminAction>()
            .notNull(),
        actorUserId: text('actor_user_id').notNull(),
        /** Bounded operator detail; never an email body, raw address or token. */
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('status_page_subscriber_admin_events_page_created_idx').on(
            table.statusPageId,
            table.createdAt.desc()
        ),
        index('status_page_subscriber_admin_events_subscriber_created_idx').on(
            table.subscriberId,
            table.createdAt.desc()
        ),
        check(
            'status_page_subscriber_admin_events_action_check',
            sql`${table.action} IN ('verify', 'remove', 'resend_confirmation', 'suppress', 'unsuppress')`
        ),
        check(
            'status_page_subscriber_admin_events_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object' AND pg_column_size(${table.detail}) <= 4096`
        ),
        check(
            'status_page_subscriber_admin_events_actor_check',
            sql`char_length(${table.actorUserId}) >= 1 AND char_length(${table.actorUserId}) <= 200`
        ),
    ]
)

export type StatusPageSubscriberSuppressionRow =
    typeof statusPageSubscriberSuppressions.$inferSelect
export type StatusPageSubscriberSuppressionInsert =
    typeof statusPageSubscriberSuppressions.$inferInsert
export type StatusPageSubscriberAdminEventRow =
    typeof statusPageSubscriberAdminEvents.$inferSelect
export type StatusPageSubscriberAdminEventInsert =
    typeof statusPageSubscriberAdminEvents.$inferInsert
