import {
    boolean,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedJson, encryptedText } from '../../codecs/codec-registry'

/**
 * Outbound log drains.
 *
 * A drain is CONFIGURATION, not a log store: the deployment/service log rows stay in
 * `deployment_logs` and are the record. The drain copies a bounded, filtered, redacted
 * view of those rows to one operator-chosen HTTP endpoint.
 *
 * `headers` and `token` are the only secrets. Both go through the app-configured
 * encryption codecs, so the columns hold ciphertext while the dispatcher reads plaintext
 * at send time. Everything else (`url`, `filters`, batch bounds) is non-secret config and
 * is returned to an administrator.
 */

/** `loki` posts to the Loki push API; `otlp` posts OTLP/HTTP JSON logs. */
export const logDrainKindEnum = pgEnum('log_drain_kind', [
    'webhook',
    'loki',
    'otlp',
])

/** A batch moves from retrying to delivered, dead-letter, or failed (a test that never retries). */
export const logDrainDeliveryStatusEnum = pgEnum('log_drain_delivery_status', [
    'retrying',
    'delivered',
    'failed',
    'dead-letter',
])

export type LogDrainFilterConfig = {
    /** UUID of the owning project, or null/absent for every project. */
    readonly projectId?: string | null
    /** UUID of the owning service, or null/absent for every service. */
    readonly serviceId?: string | null
    /** Environment NAME (`production`, `qa`, …), or null/absent for every environment. */
    readonly environment?: string | null
    /** Inclusive minimum level; `debug` accepts everything. */
    readonly minLevel?: 'debug' | 'info' | 'warn' | 'error'
    /** Case-insensitive substring of the rendered line, or null/absent for no text filter. */
    readonly textPattern?: string | null
}

export const logDrains = pgTable(
    'log_drains',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        kind: logDrainKindEnum('kind').notNull(),
        /** http(s) only, no embedded credentials. The URL is non-secret configuration. */
        url: text('url').notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        /** Extra request headers, sealed as one envelope. Never returned by a read. */
        headers: encryptedJson('headers').$type<Record<
            string,
            string
        > | null>(),
        /** Optional bearer token, sealed. Sent as `Authorization: Bearer <token>`. */
        token: encryptedText('token'),
        filters: jsonb('filters')
            .$type<LogDrainFilterConfig>()
            .default({})
            .notNull(),
        /** Maximum lines in one HTTP request. */
        batchSize: integer('batch_size').default(100).notNull(),
        /** Maximum age of the oldest queued line before a partial batch is flushed. */
        flushIntervalMs: integer('flush_interval_ms').default(5000).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [index('log_drains_enabled_idx').on(table.enabled)]
)

/**
 * One batch's delivery ledger. The row is created before the first request and updated
 * on every attempt, so a crash mid-retry still leaves an operator-visible trace.
 *
 * `error` is a bounded, redacted sentence: never the request headers, the token, the
 * target URL's query, or a response body beyond the cap.
 */
export const logDrainDeliveries = pgTable(
    'log_drain_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        drainId: uuid('drain_id')
            .notNull()
            .references(() => logDrains.id, { onDelete: 'cascade' }),
        status: logDrainDeliveryStatusEnum('status').notNull(),
        batchSize: integer('batch_size').notNull(),
        attempts: integer('attempts').default(0).notNull(),
        statusCode: integer('status_code'),
        error: text('error'),
        firstAttemptAt: timestamp('first_attempt_at').notNull(),
        lastAttemptAt: timestamp('last_attempt_at').notNull(),
        deliveredAt: timestamp('delivered_at'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('log_drain_deliveries_drain_created_idx').on(
            table.drainId,
            table.createdAt
        ),
        index('log_drain_deliveries_created_idx').on(table.createdAt),
    ]
)
