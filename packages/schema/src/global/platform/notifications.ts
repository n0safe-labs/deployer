import { sql } from 'drizzle-orm'
import {
    boolean,
    date,
    doublePrecision,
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
import { projects, services } from '../project/deployment'
import { environments } from '../project/environment'

/**
 * The first-class alert-rule vocabulary.
 *
 * Kept next to the table because both the BFF and the dispatcher read the same
 * columns; a second literal list in either place is how a stored rule starts
 * meaning something different from the rule that is evaluated.
 */
export type AlertRuleScope = 'platform' | 'project' | 'service'
export type AlertRuleConditionKind =
    'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
export type AlertRuleComparator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'

/** Where a matched rule delivers. `allChannels` wins over `channelIds`. */
export type AlertRuleRouting = {
    channelIds: string[]
    allChannels: boolean
}

/**
 * The severity vocabulary shared by the channel matrix and the dispatcher.
 *
 * `resolved` is a recovery, not a level: a threshold never silences it, because
 * that is the message that closes an incident.
 */
export type NotificationSeverity = 'critical' | 'warning' | 'info' | 'resolved'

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
        // One managed personal channel per person; the prefix is reserved by the
        // channel service, so this cannot collide with an operator's channel.
        uniqueIndex('notification_channels_user_email_key')
            .on(table.name)
            .where(sql`${table.name} like 'user-email:%'`),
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
        /** The alert rule that routed this delivery; null for an unrouted event. */
        ruleId: uuid('rule_id').references(() => alertRules.id, {
            onDelete: 'set null',
        }),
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
        index('notification_deliveries_rule_idx').on(table.ruleId),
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

/**
 * Per-person notification control.
 *
 * ── WHY PREFS ARE A USER ROW, NOT A CHANNEL ─────────────────────────────────
 * A channel says WHERE an alert goes; a preference says WHETHER this person wants
 * it and WHEN. The dispatcher materializes a managed `email` channel per opted-in
 * user (name `user-email:<userId>`) so the delivery ledger, cooldowns and incident
 * dedupe keep working unchanged, while this row stays the source of truth for
 * routing. Quiet hours are wall-clock ranges in the person's own zone; the pure
 * planner in `shared` reads them with `Intl`, so a DST transition moves the
 * boundary instead of shifting it by an hour forever.
 */
export const notificationPreferences = pgTable(
    'notification_preferences',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .unique()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** Master switch for this person's personal routing. */
        enabled: boolean('enabled').notNull().default(true),
        /** Send the person's own email copy of an accepted event. */
        emailEnabled: boolean('email_enabled').notNull().default(true),
        /** Subscribed event types; empty means every notifiable type. */
        eventTypes: jsonb('event_types')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** Optional floor; null delivers every severity the event carries. */
        minSeverity: text('min_severity', {
            enum: ['critical', 'warning', 'info'],
        }),
        quietHoursEnabled: boolean('quiet_hours_enabled')
            .notNull()
            .default(false),
        /** Local `HH:mm`, inclusive. */
        quietHoursStart: text('quiet_hours_start').notNull().default('22:00'),
        /** Local `HH:mm`, exclusive. */
        quietHoursEnd: text('quiet_hours_end').notNull().default('07:00'),
        /** IANA zone; the range is read on this wall clock. */
        quietHoursTimezone: text('quiet_hours_timezone')
            .notNull()
            .default('UTC'),
        /** Critical/recovery messages break quiet hours unless this is off. */
        quietHoursAllowCritical: boolean('quiet_hours_allow_critical')
            .notNull()
            .default(true),
        /** `immediate` sends each event; the others collect a digest. */
        digestCadence: text('digest_cadence', {
            enum: ['immediate', 'hourly', 'daily'],
        })
            .notNull()
            .default('immediate'),
        /** Local hour (0–23) a daily digest is due. */
        digestHour: integer('digest_hour').notNull().default(9),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [index('notification_preferences_enabled_idx').on(table.enabled)]
)

/**
 * Events held for a person until their digest is due.
 *
 * The unique `(user_id, event_id)` is the idempotency guarantee: a retried outbox
 * envelope cannot create a second digest row, exactly as the delivery ledger
 * prevents a second channel send. The message is snapshotted so a digest still
 * reads correctly after the source incident is gone.
 */
export const notificationDigestQueue = pgTable(
    'notification_digest_queue',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** The managed personal-email channel the digest is delivered through. */
        channelId: uuid('channel_id')
            .notNull()
            .references(() => notificationChannels.id, { onDelete: 'cascade' }),
        /** The outbox envelope id; also the delivery-ledger event id. */
        eventId: uuid('event_id').notNull(),
        eventType: text('event_type').notNull(),
        severity: text('severity', {
            enum: ['critical', 'warning', 'info', 'resolved'],
        }).notNull(),
        title: text('title').notNull(),
        body: text('body').notNull(),
        resourceKey: text('resource_key').notNull(),
        projectId: uuid('project_id'),
        link: text('link'),
        occurredAt: timestamp('occurred_at', {
            withTimezone: true,
        }).notNull(),
        /** When the digest may be sent, already adjusted for quiet hours. */
        dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
        status: text('status', {
            enum: ['pending', 'delivered', 'failed'],
        })
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        lastError: text('last_error'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_digest_queue_user_event_key').on(
            table.userId,
            table.eventId
        ),
        index('notification_digest_queue_due_idx').on(
            table.status,
            table.dueAt
        ),
        index('notification_digest_queue_user_idx').on(table.userId),
    ]
)

/**
 * Scheduled maintenance windows.
 *
 * A window is either a one-off absolute interval or a recurring local-time range
 * (the same shape release freezes use: `days` names the day the range starts,
 * `from` inclusive, `to` exclusive, `from > to` crosses midnight). It answers two
 * independent questions: does it silence alerts, and what should a deployment do.
 * Both are columns, not prose, so the dispatcher and the release policy read the
 * same row and cannot disagree.
 *
 * `nodeId` is a Swarm node id, not a foreign key: the node inventory lives in the
 * node-local SQLite store, while windows are platform-wide Postgres rows.
 */
export const maintenanceWindows = pgTable(
    'maintenance_windows',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        scope: text('scope', {
            enum: ['platform', 'project', 'service', 'node'],
        }).notNull(),
        /** Required for `project`; null otherwise. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /** Required for `service`; null otherwise. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /** Required for `node`; a Swarm node id. */
        nodeId: text('node_id'),
        scheduleKind: text('schedule_kind', {
            enum: ['one_off', 'recurring'],
        })
            .notNull()
            .default('one_off'),
        /** Half-open absolute interval for a one-off window. */
        startsAt: timestamp('starts_at', { withTimezone: true }),
        endsAt: timestamp('ends_at', { withTimezone: true }),
        /** 0 = Sunday … 6 = Saturday; empty means every day. */
        days: jsonb('days').$type<number[]>().notNull().default([]),
        /** Local `HH:mm`, inclusive. */
        fromTime: text('from_time').notNull().default('00:00'),
        /** Local `HH:mm`, exclusive. */
        toTime: text('to_time').notNull().default('00:00'),
        /** IANA zone for a recurring window (and its silence/digest boundary). */
        timezone: text('timezone').notNull().default('UTC'),
        /** Silence channel and personal notifications while active. */
        suppressNotifications: boolean('suppress_notifications')
            .notNull()
            .default(true),
        /** What a release attempt does: allow, hold until close, or refuse. */
        deploymentAction: text('deployment_action', {
            enum: ['allow', 'block', 'queue'],
        })
            .notNull()
            .default('allow'),
        enabled: boolean('enabled').notNull().default(true),
        reason: text('reason'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('maintenance_windows_enabled_idx').on(table.enabled),
        index('maintenance_windows_scope_idx').on(
            table.scope,
            table.projectId,
            table.serviceId
        ),
        index('maintenance_windows_starts_idx').on(table.startsAt),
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

/**
 * First-class alert rules.
 *
 * ── WHY A RULE IS NOT A CHANNEL SWITCH ──────────────────────────────────────
 * The channel matrix answers "does channel X want event Y". It cannot say
 * "page the database team when p99 latency stays above 1 s for ten minutes,
 * but only for the `api` service in `production`". A rule carries the
 * condition (event or metric/health/SLO signal), the target (project, service,
 * environment), the severity it raises, where it routes, how long it must hold
 * and how often it may repeat.
 *
 * `conditionKind` is the one enum that picks which condition columns apply:
 *
 * | kind     | `eventType`            | `metric`                         |
 * |----------|------------------------|----------------------------------|
 * | `event`  | a registry event type  | null                             |
 * | `metric` | null                   | a metric key                     |
 * | `health` | null                   | a health signal key              |
 * | `slo`    | null                   | an SLO objective key             |
 * | `budget` | null                   | an error-budget key              |
 * | `engine` | null                   | an engine/cluster signal key     |
 *
 * `durationSeconds` is how long the condition must hold before the rule
 * fires; an event condition is a transition, so it is satisfied at once.
 * `routing` is explicit so a rule can page one channel while a broad channel
 * stays informational. `allChannels: true` means "everything that accepts the
 * raised event", preserving the old behaviour when an operator wants it.
 */
export const alertRules = pgTable(
    'alert_rules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        description: text('description'),
        scope: text('scope', {
            enum: ['platform', 'project', 'service'],
        }).notNull(),
        /** Required for `project`; null otherwise. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /** Required for `service`; null otherwise. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /** Optional further narrowing; null means every environment. */
        environmentId: uuid('environment_id').references(
            () => environments.id,
            { onDelete: 'set null' }
        ),
        conditionKind: text('condition_kind', {
            enum: ['event', 'metric', 'health', 'slo', 'budget', 'engine'],
        }).notNull(),
        /** A registry event type for `event`; null for a derived signal rule. */
        eventType: text('event_type'),
        /** The metric/signal key for a non-event rule. */
        metric: text('metric'),
        /** How `value` is compared to `threshold`; null means "presence only". */
        comparator: text('comparator', {
            enum: ['gt', 'gte', 'lt', 'lte', 'eq', 'neq'],
        }),
        threshold: doublePrecision('threshold'),
        /** The condition must hold this long before the rule fires (0 = now). */
        durationSeconds: integer('duration_seconds').notNull().default(0),
        /** The severity a match raises; an event rule never lowers the event's own. */
        severity: text('severity', {
            enum: ['critical', 'warning', 'info'],
        }).notNull(),
        /** Where a match goes; `allChannels` ignores `channelIds`. */
        routing: jsonb('routing')
            .$type<AlertRuleRouting>()
            .notNull()
            .default({ channelIds: [], allChannels: true }),
        /** Static labels a silence may match (`team=database`). */
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
        /** Minimum seconds between two notifications for the same resource. */
        cooldownSeconds: integer('cooldown_seconds').notNull().default(900),
        enabled: boolean('enabled').notNull().default(true),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('alert_rules_enabled_idx').on(table.enabled),
        index('alert_rules_scope_idx').on(
            table.scope,
            table.projectId,
            table.serviceId
        ),
        index('alert_rules_condition_idx').on(
            table.conditionKind,
            table.eventType,
            table.metric
        ),
    ]
)

/**
 * The last evaluation of one rule against one subject.
 *
 * `conditionSince` is what makes `durationSeconds` real across evaluations: the
 * first read that sees a signal records it, and the rule only fires once the
 * signal has been present for the configured duration. The row is deleted when
 * the signal clears, so the next firing starts a fresh clock.
 */
export const alertRuleStates = pgTable(
    'alert_rule_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        ruleId: uuid('rule_id')
            .notNull()
            .references(() => alertRules.id, { onDelete: 'cascade' }),
        /** The actual subject (`service:<id>`, `node:<id>`, `platform`). */
        subjectKey: text('subject_key').notNull(),
        /** When the condition was first observed. */
        conditionSince: timestamp('condition_since', {
            withTimezone: true,
        }).notNull(),
        /** Last measured value, when the signal carries one. */
        lastValue: doublePrecision('last_value'),
        /** Last read that still saw the condition. */
        lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
        /** Last successful notification, for the rule's own cooldown. */
        lastNotifiedAt: timestamp('last_notified_at', {
            withTimezone: true,
        }),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('alert_rule_states_rule_subject_key').on(
            table.ruleId,
            table.subjectKey
        ),
        index('alert_rule_states_rule_idx').on(table.ruleId),
    ]
)

/**
 * Ad-hoc silences: a bounded exception on top of the regular schedule.
 *
 * A maintenance window is a cadence the platform plans around; a silence is the
 * answer to "we are doing this right now, stop paging". It is scoped to the
 * whole platform, one project/service, one rule, or a label (`team=database`),
 * always carries a reason and an end, and is written to the audit log by the
 * BFF. The dispatcher evaluates it immediately before delivery, so a silence
 * takes effect on the next event without a restart.
 */
export const alertSilences = pgTable(
    'alert_silences',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        scope: text('scope', {
            enum: ['platform', 'project', 'service', 'rule', 'label'],
        }).notNull(),
        /** Required for `project`; null otherwise. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /** Required for `service`; null otherwise. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /** Required for `rule`; deleting the rule removes its explicit silences. */
        ruleId: uuid('rule_id').references(() => alertRules.id, {
            onDelete: 'cascade',
        }),
        /** Required for `label`; the key a rule/event label must carry. */
        labelKey: text('label_key'),
        /** Optional for `label`: null matches the key whatever its value. */
        labelValue: text('label_value'),
        /** Half-open interval: [startsAt, endsAt). */
        startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
        endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
        /** Why the silence exists; required so the screen can explain the quiet. */
        reason: text('reason').notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('alert_silences_window_idx').on(table.startsAt, table.endsAt),
        index('alert_silences_scope_idx').on(
            table.scope,
            table.projectId,
            table.serviceId,
            table.ruleId
        ),
    ]
)
