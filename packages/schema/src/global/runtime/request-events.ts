import {
    bigint,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Traefik access-log events: one row per request the ingress answered.
 *
 * ── WHY THIS IS A BOUNDED RECENT STORE ─────────────────────────────────────
 * The access log is a stream, not a ledger. Keeping every line would grow without
 * limit and turn an observability screen into a database copy. The collector keeps
 * a rolling window (7 days, capped rows) and the read side says when its sample is
 * truncated; the raw container log remains the system of record.
 *
 * ── WHAT IS NOT STORED ─────────────────────────────────────────────────────
 * The request path is stored WITHOUT its query string. Query strings routinely
 * carry reset tokens, API keys and session material, and the console has no use
 * for them: the path is what the screen groups by. The parser also drops
 * credential-shaped path segments (JWTs, `;jsessionid=…`).
 *
 * `fingerprint` is a SHA-256 over the parsed request identity. Docker can return
 * an overlapping log range after a restart; the unique index turns the replay
 * into a no-op instead of a duplicated request.
 */
export const requestEvents = pgTable(
    'request_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The access log's StartUTC. */
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        /**
         * Stable hash of the parsed event identity. Not exposed by the contract;
         * it exists so an overlapping Docker log read cannot double-count a request.
         */
        fingerprint: text('fingerprint').notNull(),
        method: text('method').notNull(),
        /** RequestHost, lower-cased; the port is not part of the host identity. */
        host: text('host').notNull(),
        /** Path only: the query string and fragment are removed before the write. */
        path: text('path').notNull(),
        status: integer('status').notNull(),
        /** `1xx`…`5xx`; derived from `status` so a filter and a chart agree. */
        statusClass: text('status_class').notNull(),
        /** Traefik `Duration` converted from nanoseconds to whole milliseconds. */
        durationMs: integer('duration_ms'),
        /** Downstream response bytes when the log reports them. */
        bytes: bigint('bytes', { mode: 'number' }),
        /** Client IP/host only; the ephemeral source port is not stored. */
        clientAddress: text('client_address'),
        /** Truncated; the log carries it only when the ingress keeps that header. */
        userAgent: text('user_agent'),
        router: text('router'),
        service: text('service'),
        entryPoint: text('entry_point'),
        requestId: text('request_id'),
        /** Access-log adapter that produced this event (`traefik`, `docker`, `kubernetes`, `nomad`). */
        source: text('source').notNull().default('traefik'),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('request_events_fingerprint_uniq').on(table.fingerprint),
        index('request_events_occurred_idx').on(table.occurredAt),
        index('request_events_host_occurred_idx').on(
            table.host,
            table.occurredAt
        ),
        index('request_events_status_occurred_idx').on(
            table.status,
            table.occurredAt
        ),
        index('request_events_source_occurred_idx').on(
            table.source,
            table.occurredAt
        ),
    ]
)

export type RequestEventRow = typeof requestEvents.$inferSelect
export type NewRequestEventRow = typeof requestEvents.$inferInsert
