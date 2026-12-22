import { sql } from 'drizzle-orm'
import {
    bigserial,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
} from 'drizzle-orm/pg-core'

/**
 * Auth audit trail — append-only.
 *
 * Every row is an event that already happened: sign-in, sign-out, a role change, a ban, a key minted or revoked. The
 * table has no `updated_at` and no writer path that updates a row, so "what did the platform record" is answered by an
 * ordered read, not by reconstructing state.
 *
 * Why a table of its own instead of `core_event_logs`: the audit trail must be readable by an operator with the
 * `audit:read` capability (`AUTH-029`), and the event journal's `(namespace, event_name, event_key, sequence)` shape
 * describes replay cursors, not an audit question. An auth event is produced once, by the auth boundary, and only read.
 */
export const authAuditEvents = pgTable(
    'auth_audit_events',
    {
        /** Insertion order. An audit read is chronological, so the sequence is the id. */
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** The action, from the catalog in `@deployer/auth/audit` (`sign-in`, `role-change`, …). */
        action: text('action').notNull(),
        /** The tenant the event is attributed to; null for platform-wide or unattributed rows. */
        organizationId: text('organization_id'),
        /** Who caused it, when the request was authenticated. */
        actorId: text('actor_id'),
        /** Who it happened to, when the action names a subject (the user a role was granted to). */
        targetId: text('target_id'),
        /** Forwarded client address, as the session itself records it. */
        ip: text('ip'),
        userAgent: text('user_agent'),
        /** Action-specific facts: the previous and new role, the key id, the refusal reason. Never a secret. */
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        /** Request correlation identifier; null for historical rows. */
        correlationId: text('correlation_id'),
        /** Request identifier; null for historical rows. */
        requestId: text('request_id'),
        /** W3C traceparent header value; null when no trace was active. */
        traceparent: text('traceparent'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
    },
    (table) => [
        index('auth_audit_events_action_idx').on(table.action),
        index('auth_audit_events_organization_id_idx').on(
            table.organizationId,
            table.id
        ),
        index('auth_audit_events_organization_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('auth_audit_events_actor_idx').on(table.actorId),
        index('auth_audit_events_target_idx').on(table.targetId),
        index('auth_audit_events_created_at_idx').on(table.createdAt),
        index('auth_audit_events_result_created_idx').on(
            sql`COALESCE(${table.detail}->>'result', 'success')`,
            table.createdAt.desc()
        ),
        index('auth_audit_events_action_created_idx').on(
            table.action,
            table.createdAt.desc()
        ),
        index('auth_audit_events_correlation_id_idx')
            .on(table.correlationId)
            .where(sql`${table.correlationId} is not null`),
        index('auth_audit_events_request_id_idx')
            .on(table.requestId)
            .where(sql`${table.requestId} is not null`),
        index('auth_audit_events_traceparent_idx')
            .on(table.traceparent)
            .where(sql`${table.traceparent} is not null`),
    ]
)
