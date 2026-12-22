import { sql } from 'drizzle-orm'
import {
    bigserial,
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

/**
 * H08 heartbeat/dead-man monitors.
 *
 * ── WHY `token_hash` ONLY ───────────────────────────────────────────────────
 * A ping token is a bearer credential: anyone holding it can mark the monitor
 * alive. The database stores only its SHA-256 hex digest (unique, so lookup is
 * one indexed read) and never the plaintext. The token is returned once on
 * create or rotate; list/get never carry it. A deleted, paused or revoked
 * monitor is refused with the same generic ping response as an unknown token,
 * so the route cannot be used to enumerate monitors.
 *
 * ── WHY THE STATE IS A COLUMN, NOT DERIVED ON READ ──────────────────────────
 * The background evaluator persists state transitions (`unknown → healthy →
 * late → down`, recovery on ping) with a conditional update against the row it
 * read and a unique dedupe key on the event, so two replicas or a retried tick
 * cannot write the same transition twice. The screen reads the persisted truth.
 *
 * ── WHY `last_ping_at` AND `last_state_changed_at` ARE SEPARATE ─────────────
 * Pings move liveness; state transitions move the timeline. An operator needs
 * both: "last seen five minutes ago" and "went down two minutes ago".
 */
export type HeartbeatMonitorState = 'unknown' | 'healthy' | 'late' | 'down'
export type HeartbeatMonitorStatus = 'active' | 'paused' | 'revoked'

export const HEARTBEAT_INTERVAL_SECONDS_MIN = 1
export const HEARTBEAT_INTERVAL_SECONDS_MAX = 86_400
export const HEARTBEAT_GRACE_SECONDS_MIN = 0
export const HEARTBEAT_GRACE_SECONDS_MAX = 86_400

export const heartbeatMonitors = pgTable(
    'heartbeat_monitors',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id'),
        name: text('name').notNull(),
        description: text('description'),
        expectedIntervalSeconds: integer('expected_interval_seconds').notNull(),
        graceSeconds: integer('grace_seconds').notNull(),
        /** SHA-256 hex digest of the bearer ping token; never plaintext. */
        tokenHash: text('token_hash').notNull(),
        state: text('state')
            .$type<HeartbeatMonitorState>()
            .notNull()
            .default('unknown'),
        status: text('status')
            .$type<HeartbeatMonitorStatus>()
            .notNull()
            .default('active'),
        pausedAt: timestamp('paused_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        lastPingAt: timestamp('last_ping_at', { withTimezone: true }),
        lastStateChangedAt: timestamp('last_state_changed_at', {
            withTimezone: true,
        }),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('heartbeat_monitors_token_hash_uniq').on(table.tokenHash),
        uniqueIndex('heartbeat_monitors_org_name_uniq').on(
            table.organizationId,
            table.name
        ),
        index('heartbeat_monitors_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'heartbeat_monitors_name_check',
            sql`length(btrim(${table.name})) > 0 AND char_length(${table.name}) <= 200`
        ),
        check(
            'heartbeat_monitors_description_check',
            sql`${table.description} IS NULL OR char_length(${table.description}) <= 4000`
        ),
        check(
            'heartbeat_monitors_interval_check',
            sql`${table.expectedIntervalSeconds} BETWEEN 1 AND 86400`
        ),
        check(
            'heartbeat_monitors_grace_check',
            sql`${table.graceSeconds} BETWEEN 0 AND 86400`
        ),
        check(
            'heartbeat_monitors_token_hash_check',
            sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'heartbeat_monitors_state_check',
            sql`${table.state} IN ('unknown', 'healthy', 'late', 'down')`
        ),
        check(
            'heartbeat_monitors_status_check',
            sql`${table.status} IN ('active', 'paused', 'revoked')`
        ),
        check(
            'heartbeat_monitors_status_coherence_check',
            sql`(
                (${table.status} = 'active' AND ${table.pausedAt} IS NULL AND ${table.revokedAt} IS NULL)
                OR (${table.status} = 'paused' AND ${table.pausedAt} IS NOT NULL AND ${table.revokedAt} IS NULL)
                OR (${table.status} = 'revoked' AND ${table.revokedAt} IS NOT NULL)
            )`
        ),
    ]
)

/** One accepted ping (only active monitors accept pings). */
export const heartbeatPings = pgTable(
    'heartbeat_pings',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        monitorId: uuid('monitor_id')
            .notNull()
            .references(() => heartbeatMonitors.id, { onDelete: 'cascade' }),
        receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
        /** Bounded/redacted caller source (never a raw unbounded header). */
        source: text('source'),
        /** Bounded user agent. */
        userAgent: text('user_agent'),
    },
    (table) => [
        index('heartbeat_pings_monitor_received_idx').on(
            table.monitorId,
            table.receivedAt.desc()
        ),
        check(
            'heartbeat_pings_source_check',
            sql`${table.source} IS NULL OR char_length(${table.source}) <= 200`
        ),
        check(
            'heartbeat_pings_user_agent_check',
            sql`${table.userAgent} IS NULL OR char_length(${table.userAgent}) <= 500`
        ),
    ]
)

export type HeartbeatMonitorEventKind =
    | 'ping'
    | 'late'
    | 'down'
    | 'recovered'
    | 'paused'
    | 'resumed'
    | 'created'
    | 'updated'
    | 'deleted'
    | 'revoked'

/** Append-only timeline of pings and state/status transitions. */
export const heartbeatMonitorEvents = pgTable(
    'heartbeat_monitor_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        monitorId: uuid('monitor_id')
            .notNull()
            .references(() => heartbeatMonitors.id, { onDelete: 'cascade' }),
        kind: text('kind').$type<HeartbeatMonitorEventKind>().notNull(),
        previousState: text('previous_state').$type<HeartbeatMonitorState>(),
        nextState: text('next_state').$type<HeartbeatMonitorState>(),
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        /** Unique for evaluator/ping transitions; null for non-idempotent metadata events. */
        dedupeKey: text('dedupe_key'),
    },
    (table) => [
        uniqueIndex('heartbeat_monitor_events_dedupe_key_uniq').on(
            table.dedupeKey
        ),
        index('heartbeat_monitor_events_monitor_occurred_idx').on(
            table.monitorId,
            table.occurredAt.desc()
        ),
        check(
            'heartbeat_monitor_events_kind_check',
            sql`${table.kind} IN ('ping', 'late', 'down', 'recovered', 'paused', 'resumed', 'created', 'updated', 'deleted', 'revoked')`
        ),
        check(
            'heartbeat_monitor_events_state_check',
            sql`(
                (${table.previousState} IS NULL OR ${table.previousState} IN ('unknown', 'healthy', 'late', 'down'))
                AND (${table.nextState} IS NULL OR ${table.nextState} IN ('unknown', 'healthy', 'late', 'down'))
            )`
        ),
        check(
            'heartbeat_monitor_events_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object' AND octet_length(${table.detail}::text) <= 4096`
        ),
        check(
            'heartbeat_monitor_events_dedupe_check',
            sql`${table.dedupeKey} IS NULL OR (char_length(${table.dedupeKey}) BETWEEN 1 AND 300)`
        ),
    ]
)

/**
 * The heartbeat evaluator's singleton lease/heartbeat, id `default`.
 *
 * Same rules as `alert_evaluator_state`: a replica claims the row only when the
 * lease is null or expired (stale-lease takeover), evaluates active monitors,
 * then finishes and releases only its own lease. `last_success_at` is the only
 * freshness proof; a failed tick keeps the previous success snapshot and stores
 * the bounded error text.
 */
export const heartbeatEvaluatorState = pgTable(
    'heartbeat_evaluator_state',
    {
        id: text('id').primaryKey().default('default'),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
        lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        lastError: text('last_error'),
        evaluatedMonitors: integer('evaluated_monitors').notNull().default(0),
        transitions: integer('transitions').notNull().default(0),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'heartbeat_evaluator_state_singleton_check',
            sql`${table.id} = 'default'`
        ),
        check(
            'heartbeat_evaluator_state_counts_check',
            sql`${table.evaluatedMonitors} >= 0 AND ${table.transitions} >= 0`
        ),
        check(
            'heartbeat_evaluator_state_lease_check',
            sql`(
                (${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL)
                OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)
            )`
        ),
        check(
            'heartbeat_evaluator_state_last_error_check',
            sql`${table.lastError} IS NULL OR char_length(${table.lastError}) <= 2000`
        ),
    ]
)

export type HeartbeatMonitorRow = typeof heartbeatMonitors.$inferSelect
export type HeartbeatMonitorInsert = typeof heartbeatMonitors.$inferInsert
export type HeartbeatPingRow = typeof heartbeatPings.$inferSelect
export type HeartbeatPingInsert = typeof heartbeatPings.$inferInsert
export type HeartbeatMonitorEventRow =
    typeof heartbeatMonitorEvents.$inferSelect
export type HeartbeatMonitorEventInsert =
    typeof heartbeatMonitorEvents.$inferInsert
export type HeartbeatEvaluatorStateRow =
    typeof heartbeatEvaluatorState.$inferSelect
