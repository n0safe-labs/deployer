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

import { projects, services } from '../project/deployment'
import { environments } from '../project/environment'

import { alertRules, notificationEscalationPolicies } from './notifications'

import type { NotificationSeverity } from './notifications'

/**
 * Routing rules, acknowledgement deadlines and route digests.
 *
 * ── WHY A ROUTE PROJECTS INTO `alert_rules` ─────────────────────────────────
 * Channels, adapters, cooldowns, the incident memo and the delivery ledger
 * already exist, and the dispatcher is the ONE thing allowed to send. A second
 * "route dispatcher" would be a second place that decides who gets paged, with
 * its own dedupe and its own idea of an incident. Instead the BFF writes ONE
 * `alert_rules` row per event type when a route is saved and records the rule id
 * in `notification_route_alert_rules`. The existing dispatcher then evaluates a
 * route exactly like any other rule: same channel matcher, same cooldown, same
 * ledger. Deleting a route deletes only the rules its projection map names, so
 * a hand-written rule is never removed by a route edit.
 *
 * ── WHY THE ACK DEADLINE IS ROUTE STATE ─────────────────────────────────────
 * `notification_route_acks` says "this route has to be acknowledged by this
 * instant". It is NOT a second escalation engine: the on-call worker in identity
 * still owns escalation steps and reads its own `notification_incident_escalations`
 * rows. The route ack is the operator-facing deadline the screen lists; an
 * acknowledgement stops the existing escalation for the same resource through
 * the shared `OnCallRepository`. Overdue is COMPUTED from `due_at` on read, never
 * stored — a stored boolean goes stale the moment the clock passes it.
 *
 * ── WHY THE DIGEST KEY IS DETERMINISTIC ─────────────────────────────────────
 * `delivery_event_id` is derived from `(route_id, event_id)` by the BFF, not
 * generated per flush. The delivery ledger is unique per `(event_id, channel_id)`,
 * so retrying a partially delivered digest reuses the same key and the dispatcher
 * skips the channels that already accepted it instead of sending a second copy.
 */

/** Where a routing rule applies. Exactly one of the three ids is set, per the CHECK. */
export type NotificationRouteScope =
    'platform' | 'project' | 'service' | 'environment'

/** An ack is only ever `pending`, `acknowledged` or `cancelled`; overdue is computed. */
export type NotificationRouteAckState = 'pending' | 'acknowledged' | 'cancelled'

/**
 * A digest row's lifecycle. `not_configured` is a real answer, not a failure:
 * the channel was never called because it lacks credentials.
 */
export type NotificationRouteDigestStatus =
    'pending' | 'flushed' | 'failed' | 'not_configured' | 'suppressed'

export const notificationRoutes = pgTable(
    'notification_routes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        description: text('description'),
        enabled: boolean('enabled').notNull().default(true),
        scope: text('scope', {
            enum: ['platform', 'project', 'service', 'environment'],
        }).notNull(),
        /** Set only for a `project` route; the CHECK in the migration enforces it. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /** Set only for a `service` route. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /**
         * Required for an `environment` route; an optional narrowing on a
         * `project`/`service` route, exactly like `alert_rules.environment_id`.
         */
        environmentId: uuid('environment_id').references(
            () => environments.id,
            { onDelete: 'cascade' }
        ),
        /** The registry event types the route accepts; the projection makes one rule each. */
        eventTypes: jsonb('event_types')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** The severities the route accepts. An empty list is refused by the write path. */
        severities: jsonb('severities')
            .$type<NotificationSeverity[]>()
            .notNull()
            .default([]),
        /** Channels the projected `alert_rules` row routes to (`allChannels: false`). */
        channelIds: jsonb('channel_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** The projected rule's cooldown; also what the route promises the operator. */
        cooldownSeconds: integer('cooldown_seconds').notNull().default(900),
        /** The policy whose steps the on-call worker runs; a deleted policy clears it. */
        escalationPolicyId: uuid('escalation_policy_id').references(
            () => notificationEscalationPolicies.id,
            { onDelete: 'set null' }
        ),
        /** Minutes from the event that an ack is due; 0 disables the deadline. */
        acknowledgeWithinMinutes: integer('acknowledge_within_minutes')
            .notNull()
            .default(0),
        /** Minutes an accepted event waits before its digest flushes; 0 delivers immediately. */
        digestWindowMinutes: integer('digest_window_minutes')
            .notNull()
            .default(0),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        index('notification_routes_enabled_idx').on(table.enabled),
        index('notification_routes_scope_idx').on(
            table.scope,
            table.projectId,
            table.serviceId
        ),
        index('notification_routes_escalation_idx').on(
            table.escalationPolicyId
        ),
    ]
)

/**
 * The projection map: which `alert_rules` row a route created for one event type.
 *
 * The unique `(route_id, event_type)` keeps a re-save from creating a second rule
 * for the same type. `alert_rule_id` is `set null` so a rule deleted by hand does
 * not take the route with it; the next save recreates the missing projection.
 */
export const notificationRouteAlertRules = pgTable(
    'notification_route_alert_rules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        routeId: uuid('route_id')
            .notNull()
            .references(() => notificationRoutes.id, { onDelete: 'cascade' }),
        eventType: text('event_type').notNull(),
        alertRuleId: uuid('alert_rule_id').references(() => alertRules.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_route_alert_rules_route_event_key').on(
            table.routeId,
            table.eventType
        ),
        index('notification_route_alert_rules_rule_idx').on(table.alertRuleId),
    ]
)

/**
 * One acknowledgement deadline per (route, event).
 *
 * `state` never carries "overdue": reading compares `due_at` to now. Cancelling
 * is its own state so a recovery can close a deadline without claiming a person
 * acknowledged it.
 */
export const notificationRouteAcks = pgTable(
    'notification_route_acks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        routeId: uuid('route_id')
            .notNull()
            .references(() => notificationRoutes.id, { onDelete: 'cascade' }),
        /** The outbox envelope id; `(route_id, event_id)` is the idempotency key. */
        eventId: uuid('event_id').notNull(),
        /** `<aggregateType>:<aggregateId>` — the incident key the ack is about. */
        resourceKey: text('resource_key').notNull(),
        /** Snapshot of the route's policy, so a later route edit does not rewrite history. */
        escalationPolicyId: uuid('escalation_policy_id').references(
            () => notificationEscalationPolicies.id,
            { onDelete: 'set null' }
        ),
        dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
        acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
        acknowledgedBy: text('acknowledged_by'),
        state: text('state', {
            enum: ['pending', 'acknowledged', 'cancelled'],
        })
            .notNull()
            .default('pending'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('notification_route_acks_route_event_key').on(
            table.routeId,
            table.eventId
        ),
        // The screen's "what is late" read: state first, then the nearest deadline.
        index('notification_route_acks_state_due_idx').on(
            table.state,
            table.dueAt
        ),
        index('notification_route_acks_route_idx').on(table.routeId),
        // A recovery cancels every open deadline for its resource.
        index('notification_route_acks_resource_idx').on(table.resourceKey),
    ]
)

/**
 * Events a route held for a digest window.
 *
 * The row snapshots the message (title/body/link) so a flush still reads
 * correctly after the source aggregate changes. `(route_id, event_id)` is
 * unique, exactly like the personal digest queue, so a retried outbox envelope
 * cannot queue the same event twice.
 */
export const notificationRouteDigests = pgTable(
    'notification_route_digests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        routeId: uuid('route_id')
            .notNull()
            .references(() => notificationRoutes.id, { onDelete: 'cascade' }),
        /** The outbox envelope id; `(route_id, event_id)` is the idempotency key. */
        eventId: uuid('event_id').notNull(),
        /** The delivery-ledger event id; deterministic from (route, event) so a retry is idempotent. */
        deliveryEventId: uuid('delivery_event_id').notNull(),
        eventType: text('event_type').notNull(),
        severity: text('severity', {
            enum: ['critical', 'warning', 'info', 'resolved'],
        }).notNull(),
        title: text('title').notNull(),
        body: text('body').notNull(),
        resourceKey: text('resource_key').notNull(),
        projectId: uuid('project_id'),
        link: text('link'),
        /** The channels the projected rule routes to, snapshotted at enqueue time. */
        channelIds: jsonb('channel_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        occurredAt: timestamp('occurred_at', {
            withTimezone: true,
        }).notNull(),
        /** When the digest may be flushed (`occurredAt + route.digestWindowMinutes`). */
        dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
        status: text('status', {
            enum: [
                'pending',
                'flushed',
                'failed',
                'not_configured',
                'suppressed',
            ],
        })
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        lastError: text('last_error'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        /** Owner of the in-flight claim; null when unclaimed. */
        claimOwner: text('claim_owner'),
        /** Claim lease expiry; once <= now another worker may take over. */
        claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
    },
    (table) => [
        uniqueIndex('notification_route_digests_route_event_key').on(
            table.routeId,
            table.eventId
        ),
        // The explicit flush reads only rows that are due.
        index('notification_route_digests_status_due_idx').on(
            table.status,
            table.dueAt
        ),
        // The due-claim query scans retryable due rows and filters by lease expiry.
        index('notification_route_digests_status_due_claim_idx').on(
            table.status,
            table.dueAt,
            table.claimExpiresAt
        ),
        index('notification_route_digests_route_idx').on(table.routeId),
    ]
)

/**
 * The route-digest flusher's heartbeat — exactly one row, id `default`.
 *
 * ── WHY THE COUNTS ARE A SNAPSHOT ──────────────────────────────────────────
 * Like `alert_evaluator_state`, this table distinguishes "the worker ran" from
 * "the worker succeeded". `last_finished_at` records every completed tick
 * whatever its outcome; `last_success_at` is updated only by a tick that
 * finished without a storage or claim error, and is the only freshness proof.
 * `last_error` stays until a later success clears it. The counts describe the
 * last successful tick's work so a failed tick never overwrites them with a
 * misleading all-zero snapshot.
 *
 * `lease_owner`/`lease_expires_at` cover the latest tick's heartbeat window: a
 * stale lease means no tick is currently running, never success. Digest rows
 * have their own per-row claims for `FOR UPDATE SKIP LOCKED`; this heartbeat
 * does not serialize replicas.
 */
export const notificationRouteDigestWorkerState = pgTable(
    'notification_route_digest_worker_state',
    {
        /** The singleton key; the CHECK in the migration keeps it `default`. */
        id: text('id').primaryKey().default('default'),
        lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
        lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
        /** Last tick that completed without an error; the only freshness proof. */
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        lastError: text('last_error'),
        /** Counts from the last successful tick. */
        claimed: integer('claimed').notNull().default(0),
        flushed: integer('flushed').notNull().default(0),
        failed: integer('failed').notNull().default(0),
        notConfigured: integer('not_configured').notNull().default(0),
        suppressed: integer('suppressed').notNull().default(0),
        /** The worker tick that currently (or last) held the heartbeat lease. */
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    }
)
