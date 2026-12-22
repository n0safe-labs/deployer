import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { heartbeatMonitors } from './heartbeat-monitor'

/**
 * Heartbeat notification delivery ledger.
 *
 * ── WHY A SEPARATE LEDGER FROM `notification_deliveries` ────────────────────
 * `notification_deliveries` is the transport-level memo keyed by the outbox
 * envelope id. A heartbeat transition is not an outbox envelope: it is produced
 * by the evaluator (or the public ping route) and must survive retries, route
 * changes and channel outages with its own bounded retry schedule. Each row is
 * one `(transition event, channel)` delivery, plus one unrouted row when no
 * notification route/channel is configured so the refusal is persisted rather
 * than invented.
 *
 * ── WHY THE DELIVERY EVENT ID IS DETERMINISTIC ──────────────────────────────
 * `delivery_event_id` is derived from `(event_id, channel_id)` by the BFF. The
 * dispatcher's `(event_id, channel_id)` ledger then skips a channel that already
 * accepted the message when a retry reuses the same key. `event_id` is the
 * heartbeat event id for transitions and a deterministic test id for test sends;
 * `channel_id` is a soft reference so a deleted channel leaves the ledger row
 * explaining the outcome. `channel_id` is null only for the event-level
 * `not_configured` row; the partial unique index keeps that row unique too.
 */
export type HeartbeatNotificationDeliveryKind =
    'late' | 'down' | 'recovered' | 'test'

export type HeartbeatNotificationDeliveryStatus =
    'pending' | 'delivered' | 'failed' | 'suppressed' | 'not_configured'

export const heartbeatNotificationDeliveries = pgTable(
    'heartbeat_notification_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        monitorId: uuid('monitor_id')
            .notNull()
            .references(() => heartbeatMonitors.id, { onDelete: 'cascade' }),
        /** Heartbeat timeline event id (or the deterministic test event id). */
        eventId: uuid('event_id').notNull(),
        /** Deterministic uuid passed to the dispatcher's delivery ledger. */
        deliveryEventId: uuid('delivery_event_id').notNull(),
        kind: text('kind').$type<HeartbeatNotificationDeliveryKind>().notNull(),
        /** Soft reference: a deleted channel leaves the outcome row readable. */
        channelId: uuid('channel_id'),
        /** Soft reference to the route that selected this channel, when one did. */
        routeId: uuid('route_id'),
        status: text('status')
            .$type<HeartbeatNotificationDeliveryStatus>()
            .notNull()
            .default('pending'),
        /** Snapshot of the message so a retry sends the same content. */
        title: text('title').notNull(),
        body: text('body').notNull(),
        link: text('link'),
        attempts: integer('attempts').notNull().default(0),
        /** Next retry instant; null when terminal (delivered/suppressed/not_configured/exhausted). */
        nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
        /** Per-row retry claim lease. */
        claimOwner: text('claim_owner'),
        claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
        lastError: text('last_error'),
        statusCode: integer('status_code'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        /** When the transition (or test) occurred, snapshotted for retries. */
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('heartbeat_notification_deliveries_event_channel_uniq').on(
            table.eventId,
            table.channelId
        ),
        // `unique(event_id, channel_id)` treats NULL channel ids as distinct, so
        // the event-level `not_configured` row needs its own partial guarantee.
        uniqueIndex('heartbeat_notification_deliveries_unrouted_event_uniq')
            .on(table.eventId)
            .where(sql`${table.channelId} is null`),
        uniqueIndex('heartbeat_notification_deliveries_delivery_event_uniq').on(
            table.deliveryEventId
        ),
        index('heartbeat_notification_deliveries_org_monitor_created_idx').on(
            table.organizationId,
            table.monitorId,
            table.createdAt.desc()
        ),
        index('heartbeat_notification_deliveries_status_due_idx').on(
            table.status,
            table.nextAttemptAt
        ),
        index('heartbeat_notification_deliveries_claim_idx').on(
            table.status,
            table.nextAttemptAt,
            table.claimExpiresAt
        ),
        check(
            'heartbeat_notification_deliveries_kind_check',
            sql`${table.kind} IN ('late', 'down', 'recovered', 'test')`
        ),
        check(
            'heartbeat_notification_deliveries_status_check',
            sql`${table.status} IN ('pending', 'delivered', 'failed', 'suppressed', 'not_configured')`
        ),
        check(
            'heartbeat_notification_deliveries_title_check',
            sql`char_length(${table.title}) BETWEEN 1 AND 500`
        ),
        check(
            'heartbeat_notification_deliveries_body_check',
            sql`char_length(${table.body}) <= 4000`
        ),
        check(
            'heartbeat_notification_deliveries_link_check',
            sql`${table.link} IS NULL OR char_length(${table.link}) <= 2000`
        ),
        check(
            'heartbeat_notification_deliveries_attempts_check',
            sql`${table.attempts} >= 0 AND ${table.attempts} <= 100`
        ),
        check(
            'heartbeat_notification_deliveries_error_check',
            sql`${table.lastError} IS NULL OR char_length(${table.lastError}) <= 1000`
        ),
        check(
            'heartbeat_notification_deliveries_status_code_check',
            sql`${table.statusCode} IS NULL OR (${table.statusCode} >= 100 AND ${table.statusCode} <= 599)`
        ),
        check(
            'heartbeat_notification_deliveries_claim_check',
            sql`(
                (${table.claimOwner} IS NULL AND ${table.claimExpiresAt} IS NULL)
                OR (${table.claimOwner} IS NOT NULL AND ${table.claimExpiresAt} IS NOT NULL)
            )`
        ),
    ]
)

export type HeartbeatNotificationDeliveryRow =
    typeof heartbeatNotificationDeliveries.$inferSelect
export type HeartbeatNotificationDeliveryInsert =
    typeof heartbeatNotificationDeliveries.$inferInsert
