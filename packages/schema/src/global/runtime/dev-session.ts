import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * Development sessions (D04, S081–S091 / S046–S054 / S165 / S167).
 *
 * ── WHAT A DEV SESSION IS ───────────────────────────────────────────────────
 * A short-lived, token-bound workload that runs one service's image in the
 * `development` environment so a developer can exec into it, with a heartbeat
 * lease and a deterministic teardown (S090/S091). The session row is the
 * durable answer to "who is running what, under which token, until when";
 * `dev_session_events` is the append-only ledger of every transition.
 *
 * ── HASH ONLY, NEVER PLAINTEXT ──────────────────────────────────────────────
 * `token_hash` is the only token material ever persisted. The plaintext token
 * is shown exactly once, on the start response; no column here can return it.
 * `token_id` is the public, non-secret identifier of the issued token and is
 * unique so a presented token resolves to at most one row.
 *
 * ── DEFAULT-DENY CAPABILITY ─────────────────────────────────────────────────
 * `service_environment_capabilities` is the per-service, per-environment gate
 * (S054/S165): every boolean defaults to `false`, and the development
 * environment is never implicit — a row must be created and explicitly enabled
 * by an operator before a session can start. Absence of a row means deny.
 *
 * ── PLAIN TEXT IDS, NO FOREIGN KEYS ─────────────────────────────────────────
 * `service_id` / `project_id` / `session_id` are plain `text` with indexes,
 * per the D04 shared spec. The events ledger deliberately carries no FK to
 * `dev_sessions`: an append-only audit trail must survive session reaping and
 * retention without cascade surprises.
 */

export const DEV_SESSION_STATES = [
    'requested',
    'provisioning',
    'running',
    'degraded',
    'stopping',
    'stopped',
    'expired',
    'failed',
] as const
export type DevSessionState = (typeof DEV_SESSION_STATES)[number]

export const DEV_ENVIRONMENT_KINDS = [
    'production',
    'preview',
    'development',
    'custom',
] as const
export type DevEnvironmentKind = (typeof DEV_ENVIRONMENT_KINDS)[number]

export const DEV_SESSION_EVENT_TYPES = [
    'requested',
    'provisioning_started',
    'running',
    'heartbeat',
    'stopping',
    'stopped',
    'expired',
    'reaped',
    'token_issued',
    'token_revoked',
    'capability_checked',
    'failed',
    'command',
    'exit',
] as const
export type DevSessionEventType = (typeof DEV_SESSION_EVENT_TYPES)[number]

export const devSessions = pgTable(
    'dev_sessions',
    {
        id: text('id').primaryKey(),
        serviceId: text('service_id').notNull(),
        projectId: text('project_id'),
        environment: text('environment').notNull().default('development'),
        environmentSuffix: text('environment_suffix').notNull(),
        imageTag: text('image_tag').notNull(),
        workloadRef: text('workload_ref'),
        state: text('state').$type<DevSessionState>().notNull(),
        subjectUserId: text('subject_user_id').notNull(),
        tokenId: text('token_id').notNull(),
        /** Hash of the session token only; the plaintext is never stored. */
        tokenHash: text('token_hash').notNull(),
        tokenExpiresAt: timestamp('token_expires_at', {
            withTimezone: true,
        }).notNull(),
        tokenRevokedAt: timestamp('token_revoked_at', { withTimezone: true }),
        startedAt: timestamp('started_at', { withTimezone: true }),
        lastHeartbeatAt: timestamp('last_heartbeat_at', {
            withTimezone: true,
        }),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        stoppedAt: timestamp('stopped_at', { withTimezone: true }),
        stopReason: text('stop_reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('dev_sessions_token_id_uq').on(table.tokenId),
        index('dev_sessions_service_state_idx').on(
            table.serviceId,
            table.state
        ),
        index('dev_sessions_expires_at_idx').on(table.expiresAt),
        check(
            'dev_sessions_environment_check',
            sql`${table.environment} = 'development'`
        ),
        check(
            'dev_sessions_state_check',
            sql`${table.state} IN ('requested', 'provisioning', 'running', 'degraded', 'stopping', 'stopped', 'expired', 'failed')`
        ),
    ]
)

export const serviceEnvironmentCapabilities = pgTable(
    'service_environment_capabilities',
    {
        id: text('id').primaryKey(),
        serviceId: text('service_id').notNull(),
        environment: text('environment').notNull(),
        kind: text('kind').$type<DevEnvironmentKind>().notNull(),
        /** Default-deny: development is never implicit (S054/S165). */
        enabled: boolean('enabled').notNull().default(false),
        allowDeployment: boolean('allow_deployment').notNull().default(false),
        allowPreview: boolean('allow_preview').notNull().default(false),
        allowDevSession: boolean('allow_dev_session').notNull().default(false),
        enabledBy: text('enabled_by'),
        enabledAt: timestamp('enabled_at', { withTimezone: true }),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex(
            'service_environment_capabilities_service_environment_uq'
        ).on(table.serviceId, table.environment),
        check(
            'service_environment_capabilities_kind_check',
            sql`${table.kind} IN ('production', 'preview', 'development', 'custom')`
        ),
    ]
)

export const devSessionEvents = pgTable(
    'dev_session_events',
    {
        id: text('id').primaryKey(),
        /** Plain text + index, no FK: the ledger outlives the session row. */
        sessionId: text('session_id').notNull(),
        serviceId: text('service_id').notNull(),
        eventType: text('event_type').$type<DevSessionEventType>().notNull(),
        actorUserId: text('actor_user_id'),
        reason: text('reason'),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('dev_session_events_session_id_idx').on(table.sessionId),
        index('dev_session_events_created_at_idx').on(table.createdAt),
        index('dev_session_events_service_id_idx').on(table.serviceId),
        check(
            'dev_session_events_event_type_check',
            sql`${table.eventType} IN ('requested', 'provisioning_started', 'running', 'heartbeat', 'stopping', 'stopped', 'expired', 'reaped', 'token_issued', 'token_revoked', 'capability_checked', 'failed', 'command', 'exit')`
        ),
    ]
)

export type DevSessionRow = typeof devSessions.$inferSelect
export type NewDevSessionRow = typeof devSessions.$inferInsert
export type ServiceEnvironmentCapabilityRow =
    typeof serviceEnvironmentCapabilities.$inferSelect
export type NewServiceEnvironmentCapabilityRow =
    typeof serviceEnvironmentCapabilities.$inferInsert
export type DevSessionEventRow = typeof devSessionEvents.$inferSelect
export type NewDevSessionEventRow = typeof devSessionEvents.$inferInsert
