import { sql } from 'drizzle-orm'
import {
    boolean,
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

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Generic inbound webhook endpoints and their event ledger (H10 F5).
 *
 * An endpoint is configuration owned by one organization (and optionally a
 * soft project scope): the auth mode, sealed shared secret(s), accepted event
 * patterns, payload/rate bounds and an optional runbook binding. The receiver
 * authenticates every delivery against those credentials before parsing or
 * touching a runbook.
 *
 * Secrets are `encryptedText`: the codec seals the value on the way to the
 * driver, so a backup or shell SELECT sees ciphertext. Admin reads never
 * select the secret columns; only the inbound verifier and rotation path do.
 *
 * The event ledger is append-only intent plus bounded settlement: a row is
 * written BEFORE parsing/processing or triggering a runbook, carries the
 * redacted, bounded payload only, and the unique `(endpoint_id,
 * idempotency_key)` partial index is the idempotency guard for provider
 * retries. `attempts`/`next_attempt_at`/`locked_until` let a lifecycle worker
 * recover received rows with a lease instead of polling from a client.
 */

export const INBOUND_WEBHOOK_AUTH_MODES = ['hmac_sha256', 'bearer'] as const
export type InboundWebhookAuthMode = (typeof INBOUND_WEBHOOK_AUTH_MODES)[number]

export const INBOUND_WEBHOOK_EVENT_STATUSES = [
    'received',
    'verified',
    'duplicate',
    'rejected',
    'unmatched',
    'triggered',
    'trigger_failed',
    'rate_limited',
] as const
export type InboundWebhookEventStatus =
    (typeof INBOUND_WEBHOOK_EVENT_STATUSES)[number]

export const inboundWebhookEndpoints = pgTable(
    'inbound_webhook_endpoints',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Always stamped from the authenticated session. */
        organizationId: text('organization_id').notNull(),
        /** Soft project scope; no cross-tier FK/cascade. */
        projectId: uuid('project_id'),
        name: text('name').notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        authMode: text('auth_mode')
            .$type<InboundWebhookAuthMode>()
            .default('hmac_sha256')
            .notNull(),
        /** Current shared secret (HMAC key or bearer token), sealed. */
        secret: encryptedText('secret').notNull(),
        /** Previous secret kept sealed only until rotation grace expires. */
        previousSecret: encryptedText('previous_secret'),
        previousSecretExpiresAt: timestamp('previous_secret_expires_at', {
            withTimezone: true,
        }),
        secretRotatedAt: timestamp('secret_rotated_at', { withTimezone: true }),
        /** Exact event names or bounded trailing-`*` prefix patterns. */
        eventTypes: jsonb('event_types')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        maxPayloadBytes: integer('max_payload_bytes').default(65_536).notNull(),
        rateLimitPerMinute: integer('rate_limit_per_minute')
            .default(60)
            .notNull(),
        /** Soft reference to the runtime-owned runbook; validated at write time. */
        runbookId: uuid('runbook_id'),
        /** `{ dedupeKey?, reason? }` for the signed runbook trigger. */
        runbookTriggerConfig: jsonb('runbook_trigger_config')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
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
        index('inbound_webhook_endpoints_org_idx').on(table.organizationId),
        index('inbound_webhook_endpoints_org_enabled_idx').on(
            table.organizationId,
            table.enabled
        ),
        index('inbound_webhook_endpoints_runbook_idx').on(table.runbookId),
        check(
            'inbound_webhook_endpoints_auth_mode_check',
            sql`${table.authMode} IN ('hmac_sha256', 'bearer')`
        ),
        check(
            'inbound_webhook_endpoints_name_check',
            sql`char_length(${table.name}) >= 1 AND char_length(${table.name}) <= 120`
        ),
        check(
            'inbound_webhook_endpoints_max_payload_bytes_check',
            sql`${table.maxPayloadBytes} >= 256 AND ${table.maxPayloadBytes} <= 1048576`
        ),
        check(
            'inbound_webhook_endpoints_rate_limit_per_minute_check',
            sql`${table.rateLimitPerMinute} >= 1 AND ${table.rateLimitPerMinute} <= 10000`
        ),
        check(
            'inbound_webhook_endpoints_event_types_check',
            sql`jsonb_typeof(${table.eventTypes}) = 'array' AND jsonb_array_length(${table.eventTypes}) <= 50`
        ),
        check(
            'inbound_webhook_endpoints_runbook_trigger_config_check',
            sql`jsonb_typeof(${table.runbookTriggerConfig}) = 'object'`
        ),
        check(
            'inbound_webhook_endpoints_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const inboundWebhookEvents = pgTable(
    'inbound_webhook_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        endpointId: uuid('endpoint_id')
            .notNull()
            .references(() => inboundWebhookEndpoints.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id').notNull(),
        eventType: text('event_type').notNull(),
        /** Provider idempotency key; unique per endpoint when present. */
        idempotencyKey: text('idempotency_key'),
        /** Redacted, bounded JSON object; never the raw secret-bearing body. */
        payload: jsonb('payload')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        payloadBytes: integer('payload_bytes').notNull(),
        status: text('status')
            .$type<InboundWebhookEventStatus>()
            .default('received')
            .notNull(),
        matchedRunbookId: uuid('matched_runbook_id'),
        runbookRunId: text('runbook_run_id'),
        error: text('error'),
        sourceIp: text('source_ip'),
        attempts: integer('attempts').default(0).notNull(),
        nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
        lockedUntil: timestamp('locked_until', { withTimezone: true }),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        processedAt: timestamp('processed_at', { withTimezone: true }),
    },
    (table) => [
        uniqueIndex('inbound_webhook_events_endpoint_idempotency_uq')
            .on(table.endpointId, table.idempotencyKey)
            .where(sql`${table.idempotencyKey} is not null`),
        index('inbound_webhook_events_endpoint_received_idx').on(
            table.endpointId,
            table.receivedAt.desc()
        ),
        index('inbound_webhook_events_org_received_idx').on(
            table.organizationId,
            table.receivedAt.desc()
        ),
        index('inbound_webhook_events_status_due_idx').on(
            table.status,
            table.nextAttemptAt
        ),
        check(
            'inbound_webhook_events_status_check',
            sql`${table.status} IN ('received', 'verified', 'duplicate', 'rejected', 'unmatched', 'triggered', 'trigger_failed', 'rate_limited')`
        ),
        check(
            'inbound_webhook_events_event_type_check',
            sql`char_length(${table.eventType}) >= 1 AND char_length(${table.eventType}) <= 200`
        ),
        check(
            'inbound_webhook_events_idempotency_key_check',
            sql`${table.idempotencyKey} IS NULL OR char_length(${table.idempotencyKey}) <= 200`
        ),
        check(
            'inbound_webhook_events_payload_check',
            sql`jsonb_typeof(${table.payload}) = 'object'`
        ),
        check(
            'inbound_webhook_events_payload_bytes_check',
            sql`${table.payloadBytes} >= 0`
        ),
        check(
            'inbound_webhook_events_attempts_check',
            sql`${table.attempts} >= 0`
        ),
        check(
            'inbound_webhook_events_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 4000`
        ),
    ]
)

export type InboundWebhookEndpointRow =
    typeof inboundWebhookEndpoints.$inferSelect
export type NewInboundWebhookEndpointRow =
    typeof inboundWebhookEndpoints.$inferInsert
export type InboundWebhookEventRow = typeof inboundWebhookEvents.$inferSelect
export type NewInboundWebhookEventRow = typeof inboundWebhookEvents.$inferInsert
