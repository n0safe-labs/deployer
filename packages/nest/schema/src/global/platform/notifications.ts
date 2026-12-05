import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'
import { projects } from '../project/deployment'

/**
 * Notification delivery — channels, incidents and delivery attempts.
 *
 * ── WHY THE TARGET IS ENCRYPTED ─────────────────────────────────────────────
 * A Slack/Discord/webhook URL is the credential: whoever holds it can post as the
 * integration. It is stored with `encryptedText`, never returned by a read, and a
 * read response carries only a masked hint (`OBS-013`).
 *
 * ── WHY INCIDENTS ARE A TABLE ───────────────────────────────────────────────
 * `OBS-023` requires one delivery per incident and one "resolved" on recovery. A
 * memory map would forget on restart and re-alert for a service that never came
 * back. The partial unique index is the deduplication guarantee: at most one OPEN
 * incident per (channel, resource).
 */
export const notificationChannels = pgTable(
    'notification_channels',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** `platform` channels see every project; `project` channels only their own. */
        scope: text('scope', { enum: ['platform', 'project'] }).notNull(),
        /** Null for a platform channel. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        kind: text('kind', {
            enum: ['slack', 'discord', 'webhook', 'push', 'email'],
        }).notNull(),
        /** A label the operator picks, safe to show in a list. */
        name: text('name').notNull(),
        /** The delivery target: an https URL, or null for the push adapter (which uses `config.userIds`). */
        target: encryptedText('target'),
        /** HMAC secret for the `webhook` kind's `X-Deployer-Signature`. */
        signingSecret: encryptedText('signing_secret'),
        /** Non-secret adapter configuration (`userIds` for push, `recipients` for email). */
        config: jsonb('config')
            .$type<{ userIds?: string[]; recipients?: string[] }>()
            .notNull()
            .default({}),
        /** Empty means every notifiable event type (`notificationEventTypes`). */
        eventTypes: jsonb('event_types')
            .$type<string[]>()
            .notNull()
            .default([]),
        enabled: boolean('enabled').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('notification_channels_project_idx').on(table.projectId),
        index('notification_channels_enabled_idx').on(table.enabled),
    ]
)

export const notificationIncidents = pgTable(
    'notification_incidents',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        channelId: uuid('channel_id')
            .notNull()
            .references(() => notificationChannels.id, { onDelete: 'cascade' }),
        /** Who is affected: `<aggregateType>:<aggregateId>`, so a `service.up` finds the `service.down` incident. */
        resourceKey: text('resource_key').notNull(),
        /** The event that opened it. */
        eventType: text('event_type').notNull(),
        state: text('state', { enum: ['open', 'resolved'] })
            .notNull()
            .default('open'),
        /** Last SUCCESSFUL delivery; the cooldown is measured from here, not from the event's arrival. */
        lastNotifiedAt: timestamp('last_notified_at'),
        notifyCount: integer('notify_count').notNull().default(0),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('notification_incidents_channel_idx').on(table.channelId),
        index('notification_incidents_state_idx').on(table.state),
        // One open incident per (channel, resource) — the database enforces the dedupe.
        uniqueIndex('notification_incidents_open_key')
            .on(table.channelId, table.resourceKey)
            .where(sql`${table.state} = 'open'`),
    ]
)

export const notificationDeliveries = pgTable(
    'notification_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The outbox envelope's id: a retried delivery must not double-send to a channel that already succeeded. */
        eventId: uuid('event_id').notNull(),
        channelId: uuid('channel_id')
            .notNull()
            .references(() => notificationChannels.id, { onDelete: 'cascade' }),
        incidentId: uuid('incident_id').references(
            () => notificationIncidents.id,
            { onDelete: 'set null' }
        ),
        status: text('status', {
            enum: ['delivered', 'failed', 'suppressed'],
        }).notNull(),
        /** The HTTP status the target answered, when there was one. */
        statusCode: integer('status_code'),
        error: text('error'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        index('notification_deliveries_event_idx').on(table.eventId),
        index('notification_deliveries_created_idx').on(table.createdAt),
        uniqueIndex('notification_deliveries_event_channel_key').on(
            table.eventId,
            table.channelId
        ),
    ]
)
