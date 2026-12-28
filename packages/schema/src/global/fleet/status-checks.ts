import {
    boolean,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Synthetic status checks: the operator's switch and the bounded sample history.
 *
 * `service_id` is a plain uuid: the services table belongs to another service's database,
 * and cleanup moves to the `service.deleted` event consumer.
 */
export const statusCheckConfigs = pgTable(
    'status_check_configs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id').notNull(),
        /** Off keeps the stored history and stops probing; the row is the operator's switch. */
        enabled: boolean('enabled').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('status_check_configs_service_uniq').on(table.serviceId),
    ]
)

/**
 * One probe result. Append-only; the retention sweep deletes rows older than the window.
 *
 * The certificate is stored as facts (`issuer`, `expires_at`), never as a verdict: the
 * state is recomputed from `expires_at` at read time, so a certificate that crosses the
 * 14-day line between probes starts warning without waiting for the next probe.
 */
export const statusCheckSamples = pgTable(
    'status_check_samples',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id').notNull(),
        observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
        outcome: text('outcome', { enum: ['up', 'down'] }).notNull(),
        latencyMs: integer('latency_ms').notNull(),
        statusCode: integer('status_code'),
        error: text('error'),
        certIssuer: text('cert_issuer'),
        certExpiresAt: timestamp('cert_expires_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('status_check_samples_service_time_idx').on(
            table.serviceId,
            table.observedAt
        ),
        index('status_check_samples_observed_idx').on(table.observedAt),
    ]
)

export type StatusCheckConfigRow = typeof statusCheckConfigs.$inferSelect
export type StatusCheckSampleRow = typeof statusCheckSamples.$inferSelect
export type StatusCheckSampleInsert = typeof statusCheckSamples.$inferInsert
