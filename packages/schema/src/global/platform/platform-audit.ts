import { sql } from 'drizzle-orm'
import {
    bigserial,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * The small, allowlisted shape of an event's metadata.
 *
 * An audit row is read by a wider audience than the action that produced it, so the column is
 * deliberately NOT a free-form bag: only the method, the path, the HTTP status and the NAMES of
 * the fields an operation changed may be stored. Request bodies, headers, cookies and values are
 * never part of this type, and the recorder sanitizes its input against it before insert.
 */
export type PlatformAuditMetadata = {
    /** The HTTP method of the request (`POST`, `PATCH`, …). */
    readonly method?: string
    /** The request path only; no query string, because a query can carry a token. */
    readonly path?: string
    /** The status the caller saw, so a refused request is recorded as refused. */
    readonly status?: number
    /** Changed field NAMES only (`FOO`, `BAR`), never their values. */
    readonly changedKeys?: readonly string[]
    /**
     * The one free-text sentence an operator supplied (a legal-hold reason).
     *
     * Kept OUT of `canonicalAuditMetadata`: appending a field to the hashed array would
     * invalidate every row written before this version. The same sentence is carried in
     * `summary`, which IS hashed, so altering the stored reason still leaves a mismatch
     * between the row's summary and its recorded explanation. This field is a UI
     * convenience, not the evidentiary copy.
     */
    readonly reason?: string
}

/**
 * The platform audit trail — append-only and hash-chained.
 *
 * One row per privileged mutation the edge performed: a service created, a variable changed, a
 * release rolled back, a role granted. The row is written after the action, from the BFF, so it
 * records what the platform actually did rather than what a caller asked for.
 *
 * ── WHY THE HASH CHAIN ──────────────────────────────────────────────────────
 * A row with an `updated_at` or a delete path would let a privileged writer rewrite history. This
 * table has neither: `hash` is SHA-256 over the canonical event fields plus `prev_hash`, and
 * `prev_hash` is the previous row's `hash`. Altering or deleting a row breaks the chain at the
 * next event, which `audit.verify` reports by naming the first event that no longer matches.
 *
 * ── WHY NO FOREIGN KEYS ─────────────────────────────────────────────────────
 * `actor_user_id`, `project_id` and `service_id` are stored as VALUES, not references. A deleted
 * project or account must not rewrite (or cascade-delete) the record of what happened to it; an
 * audit row that cannot name the resource it was about is worth less than one that names the id
 * it had at the time.
 */
export const platformAuditEvents = pgTable(
    'platform_audit_events',
    {
        /** Insertion order: the chain is read and verified in this order. */
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** When the event happened, fixed at insert so the hash covers an exact instant. */
        occurredAt: timestamp('occurred_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        /** The authenticated actor; null for a system event (no person made it). */
        actorUserId: text('actor_user_id'),
        /** A human label captured at the time: the person's name, or `System`. */
        actorLabel: text('actor_label').notNull(),
        /** A stable action label such as `service.create` or `deploy.rollback`. */
        action: text('action').notNull(),
        /** The tenant the event is attributed to; null for platform-wide or unattributed rows. */
        organizationId: text('organization_id'),
        /** The kind of thing changed: `service`, `environment_variable`, `deployment`, … */
        resourceType: text('resource_type').notNull(),
        /** The affected row id, when the request named one. */
        resourceId: text('resource_id'),
        /** The project the resource belonged to, as it was then. */
        projectId: text('project_id'),
        /** The service the resource belonged to, as it was then. */
        serviceId: text('service_id'),
        /** One safe sentence for the list: never a value or a secret. */
        summary: text('summary').notNull(),
        /** Method, path, status and changed key names only; see {@link PlatformAuditMetadata}. */
        metadata: jsonb('metadata')
            .$type<PlatformAuditMetadata>()
            .notNull()
            .default({}),
        /** The session's recorded address, when Better Auth recorded one. */
        ip: text('ip'),
        /** The request's user agent, truncated. */
        userAgent: text('user_agent'),
        /** Request correlation identifier; not part of the hashed canonical event. */
        correlationId: text('correlation_id'),
        /** Request identifier; not part of the hashed canonical event. */
        requestId: text('request_id'),
        /** W3C traceparent header value; not part of the hashed canonical event. */
        traceparent: text('traceparent'),
        /** The previous row's `hash`; null only for the first event in the chain. */
        prevHash: text('prev_hash'),
        /** SHA-256 hex of the canonical event + `prev_hash`. */
        hash: text('hash').notNull(),
    },
    (table) => [
        index('platform_audit_events_occurred_at_idx').on(table.occurredAt),
        index('platform_audit_events_actor_idx').on(table.actorUserId),
        index('platform_audit_events_action_idx').on(table.action),
        index('platform_audit_events_organization_id_idx').on(
            table.organizationId,
            table.id
        ),
        index('platform_audit_events_organization_occurred_idx').on(
            table.organizationId,
            table.occurredAt
        ),
        index('platform_audit_events_resource_idx').on(
            table.resourceType,
            table.resourceId
        ),
        index('platform_audit_events_project_idx').on(table.projectId),
        index('platform_audit_events_service_idx').on(table.serviceId),
        index('platform_audit_events_correlation_id_idx')
            .on(table.correlationId)
            .where(sql`${table.correlationId} is not null`),
        index('platform_audit_events_request_id_idx')
            .on(table.requestId)
            .where(sql`${table.requestId} is not null`),
        index('platform_audit_events_traceparent_idx')
            .on(table.traceparent)
            .where(sql`${table.traceparent} is not null`),
        /** Two different events must not share a hash: a duplicate is a broken append. */
        uniqueIndex('platform_audit_events_hash_uniq').on(table.hash),
    ]
)
