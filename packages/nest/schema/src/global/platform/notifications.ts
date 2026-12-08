import { sql } from 'drizzle-orm'
import {
    boolean,
    date,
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
import { user } from '../identity/auth'
import { projects } from '../project/deployment'

/**
 * The severity vocabulary shared by the channel matrix and the dispatcher.
 *
 * `resolved` is a recovery, not a level: a threshold never silences it, because
 * that is the message that closes an incident.
 */
export type NotificationSeverity =
    | 'critical'
    | 'warning'
    | 'info'
    | 'resolved'

/**
 * One per-event switch. `enabled: false` mutes the event for this channel;
 * `minSeverity` overrides the channel-wide threshold for that event only.
 */
export type NotificationChannelEventRule = {
    enabled: boolean
    minSeverity?: NotificationSeverity
}

/**
 * Non-secret channel configuration.
 *
 * Every field here is safe to return in a read response. Credentials are the
 * separate, sealed `secrets` column; a URL is the `target` (also sealed).
 * `eventRules` is the per-event × per-channel matrix the settings screen edits.
 */
export type NotificationChannelConfig = {
    /** `push` kind: the accounts whose devices receive the notification. */
    userIds?: string[]
    /** `email` / `resend` kinds: the addresses that receive the notification. */
    recipients?: string[]
    /** `ntfy` kind: the topic on the configured server. */
    topic?: string
    /** `ntfy`, `gotify`, `pushover` kinds: the transport's priority. */
    priority?: number
    /** `ntfy` kind: tags rendered by the client (`warning`, `deploy`). */
    tags?: string[]
    /** `mattermost` kind: an optional channel override. */
    channel?: string
    /** `mattermost` kind: an optional display name. */
    username?: string
    /** `resend` kind: the verified sender address. */
    from?: string
    /** `apprise` kind: explicit destinations, when the endpoint takes a key only. */
    urls?: string[]
    /** `apprise` kind: the tag selector for the configured key. */
    tag?: string
    /** Per-event switches. An event absent here uses `eventTypes` / the default. */
    eventRules?: Record<string, NotificationChannelEventRule>
    /** The channel-wide minimum severity; null/absent delivers every level. */
    severityThreshold?: NotificationSeverity | null
}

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
            enum: [
                'slack',
                'discord',
                'webhook',
                'push',
                'email',
                'ntfy',
                'gotify',
                'pushover',
                'mattermost',
                'teams',
                'lark',
                'resend',
                'apprise',
            ],
        }).notNull(),
        /** A label the operator picks, safe to show in a list. */
        name: text('name').notNull(),
        /** The delivery target: an https URL, or null for adapters that address accounts (push/email). */
        target: encryptedText('target'),
        /** HMAC secret for the `webhook` kind's `X-Deployer-Signature` (and Lark's sign). */
        signingSecret: encryptedText('signing_secret'),
        /**
         * Sealed credentials as a JSON object (`token`, `userKey`, `apiKey`,
         * `larkSecret`). Sealed as a whole so a new transport does not need a
         * column, and a read response never sees the plaintext.
         */
        secrets: encryptedText('secrets'),
        /** Non-secret adapter configuration and the event matrix. */
        config: jsonb('config')
            .$type<NotificationChannelConfig>()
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
        /** HTTP attempts this delivery made inside the adapter's bounded retry budget. */
        attempts: integer('attempts').notNull().default(1),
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

/**
 * On-call schedules and escalation policies.
 *
 * ── WHY A SCHEDULE IS AN ORDERED MEMBER LIST ───────────────────────────────
 * `on_call_schedule_members.position` is the rotation order. The rotation is weekly:
 * the member at `weeks since rotation_anchor % member count` is on call from the
 * handoff weekday/time, in the schedule's IANA timezone. Storing a member list, rather
 * than one row per week, means an operator can change the rotation without rewriting
 * every past week; the anchor is the only fact that decides which week is whose.
 *
 * ── WHY OVERRIDES ARE A SEPARATE TABLE ─────────────────────────────────────
 * A swap is a bounded exception, not a change to the rotation. Overrides win while
 * they are active and then disappear from the answer. They carry their own reason
 * so the audit read can explain a handoff without guessing.
 *
 * ── WHY THE ESCALATION STATE IS LINKED TO notification_incidents ───────────
 * An incident row is per (channel, resource). The escalation is per campaign, so it
 * anchors to ONE row (the oldest open one for the resource) and stores its own
 * resourceKey/eventType snapshot. A recovery, acknowledgement or a deleted policy
 * must be able to stop it without rewriting the incident ledger.
 */
export const onCallSchedules = pgTable(
    'on_call_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** IANA zone, e.g. `Europe/Paris`. Every handoff is computed in this zone. */
        timezone: text('timezone').notNull(),
        enabled: boolean('enabled').notNull().default(true),
        /** The local calendar date the first rotation week starts (`YYYY-MM-DD`). */
        rotationAnchor: date('rotation_anchor').notNull(),
        /** 0 = Sunday … 6 = Saturday, in `timezone`. */
        handoffWeekday: integer('handoff_weekday').notNull().default(1),
        /** Local wall-clock handoff time (`HH:mm`). */
        handoffTime: text('handoff_time').notNull().default('09:00'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [index('on_call_schedules_enabled_idx').on(table.enabled)]
)

export const onCallScheduleMembers = pgTable(
    'on_call_schedule_members',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => onCallSchedules.id, { onDelete: 'cascade' }),
        /** Better Auth user id; the identity tables own the person. */
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** 0-based position in the weekly rotation. */
        position: integer('position').notNull(),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('on_call_schedule_members_position_key').on(
            table.scheduleId,
            table.position
        ),
        uniqueIndex('on_call_schedule_members_user_key').on(
            table.scheduleId,
            table.userId
        ),
        index('on_call_schedule_members_user_idx').on(table.userId),
    ]
)

export const onCallOverrides = pgTable(
    'on_call_overrides',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => onCallSchedules.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** Half-open interval: [startsAt, endsAt). */
        startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
        endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
        reason: text('reason'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        index('on_call_overrides_schedule_starts_idx').on(
            table.scheduleId,
            table.startsAt
        ),
        index('on_call_overrides_user_idx').on(table.userId),
    ]
)

export const notificationEscalationPolicies = pgTable(
    'notification_escalation_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        description: text('description'),
        enabled: boolean('enabled').notNull().default(true),
        /**
         * The policy the worker applies to a new incident. At most one enabled row may
         * be the default; the partial unique index enforces it.
         */
        isDefault: boolean('is_default').notNull().default(false),
        /** The schedule whose current member a step pages when it names no users. */
        scheduleId: uuid('schedule_id').references(() => onCallSchedules.id, {
            onDelete: 'set null',
        }),
        /** Extra passes through the step list after the first one. */
        repeatCount: integer('repeat_count').notNull().default(0),
        /** Delay after the last step before the next repeat cycle starts. */
        repeatAfterMinutes: integer('repeat_after_minutes')
            .notNull()
            .default(0),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('notification_escalation_policies_enabled_idx').on(table.enabled),
        uniqueIndex('notification_escalation_policies_default_key')
            .on(table.isDefault)
            .where(sql`${table.isDefault} = true`),
    ]
)

export const notificationEscalationSteps = pgTable(
    'notification_escalation_steps',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        policyId: uuid('policy_id')
            .notNull()
            .references(() => notificationEscalationPolicies.id, {
                onDelete: 'cascade',
            }),
        /** 0-based order in the policy. */
        position: integer('position').notNull(),
        /**
         * Minutes after the START of the current cycle (the incident opened for cycle
         * 0, the repeat start for later cycles). Absolute, not "after the previous
         * step", so a delayed worker cannot shift every later step.
         */
        afterMinutes: integer('after_minutes').notNull(),
        /** Soft references: a deleted channel is recorded as a failed attempt. */
        channelIds: jsonb('channel_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** Explicit users to push. Empty means "the schedule's current member". */
        userIds: jsonb('user_ids').$type<string[]>().notNull().default([]),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_escalation_steps_position_key').on(
            table.policyId,
            table.position
        ),
    ]
)

export const notificationIncidentEscalations = pgTable(
    'notification_incident_escalations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The anchor incident row. One escalation per row, ever. */
        notificationIncidentId: uuid('notification_incident_id')
            .notNull()
            .references(() => notificationIncidents.id, {
                onDelete: 'cascade',
            }),
        /** Snapshot: the incident row's resource key and opening event. */
        resourceKey: text('resource_key').notNull(),
        eventType: text('event_type').notNull(),
        policyId: uuid('policy_id').references(
            () => notificationEscalationPolicies.id,
            { onDelete: 'set null' }
        ),
        scheduleId: uuid('schedule_id').references(() => onCallSchedules.id, {
            onDelete: 'set null',
        }),
        status: text('status', {
            enum: [
                'active',
                'acknowledged',
                'resolved',
                'exhausted',
                'stopped',
            ],
        })
            .notNull()
            .default('active'),
        /** 0-based repeat cycle. */
        cycle: integer('cycle').notNull().default(0),
        /** The instant the current cycle's step timings are measured from. */
        cycleStartedAt: timestamp('cycle_started_at', {
            withTimezone: true,
        })
            .notNull()
            .defaultNow(),
        /** What the UI shows as "next page"; null when nothing is scheduled. */
        nextDueAt: timestamp('next_due_at', { withTimezone: true }),
        lastDispatchedAt: timestamp('last_dispatched_at', {
            withTimezone: true,
        }),
        acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
        acknowledgedBy: text('acknowledged_by'),
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),
        stoppedAt: timestamp('stopped_at', { withTimezone: true }),
        stopReason: text('stop_reason'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_incident_escalations_incident_key').on(
            table.notificationIncidentId
        ),
        index('notification_incident_escalations_status_idx').on(table.status),
        index('notification_incident_escalations_resource_idx').on(
            table.resourceKey
        ),
        index('notification_incident_escalations_created_idx').on(
            table.createdAt
        ),
    ]
)

export const notificationEscalationEvents = pgTable(
    'notification_escalation_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        escalationId: uuid('escalation_id')
            .notNull()
            .references(() => notificationIncidentEscalations.id, {
                onDelete: 'cascade',
            }),
        /** Null when the step was deleted after the attempt; the history survives. */
        stepId: uuid('step_id').references(
            () => notificationEscalationSteps.id,
            { onDelete: 'set null' }
        ),
        stepPosition: integer('step_position').notNull(),
        cycle: integer('cycle').notNull(),
        status: text('status', {
            enum: ['delivering', 'delivered', 'partial', 'failed', 'no_target'],
        }).notNull(),
        scheduledFor: timestamp('scheduled_for', {
            withTimezone: true,
        }).notNull(),
        attemptedAt: timestamp('attempted_at', { withTimezone: true }),
        /** Targets as the step named them, not resolved names. */
        channelIds: jsonb('channel_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        userIds: jsonb('user_ids').$type<string[]>().notNull().default([]),
        error: text('error'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_escalation_events_step_key').on(
            table.escalationId,
            table.stepId,
            table.cycle
        ),
        index('notification_escalation_events_escalation_idx').on(
            table.escalationId,
            table.createdAt
        ),
        index('notification_escalation_events_created_idx').on(table.createdAt),
    ]
)
