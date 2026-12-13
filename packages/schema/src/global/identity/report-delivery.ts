import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { analyticsReports, analyticsReportConfigs } from './analytics'

/**
 * The delivery ledger of a scheduled analytics report.
 *
 * ── WHY A LEDGER AND NOT COLUMNS ON THE CONFIG ──────────────────────────────
 * A schedule runs repeatedly. The unique `(config_id, period_start)` index is the
 * idempotency guard: a worker restart, two replicas or a retried tick all try to
 * write the same period and only one row is inserted. The dashboard reads the
 * newest row per configuration to say when it last ran and whether it was
 * delivered.
 *
 * ── WHAT IS RECORDED ────────────────────────────────────────────────────────
 * The report row that was generated, the period it covers, the recipients, the
 * rendered format and the transport outcome. `error_message` is a bounded,
 * redacted sentence (never the SMTP password or a full provider response).
 */
export const reportDeliveryStatusEnum = pgEnum('report_delivery_status', [
    'claimed',
    'delivered',
    'failed',
])

export const analyticsReportDeliveries = pgTable(
    'analytics_report_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .notNull()
            .references(() => analyticsReportConfigs.id, {
                onDelete: 'cascade',
            }),
        /** Null when the report could not be generated at all. */
        reportId: uuid('report_id').references(() => analyticsReports.id, {
            onDelete: 'set null',
        }),
        status: reportDeliveryStatusEnum('status').notNull(),
        periodStart: timestamp('period_start', {
            withTimezone: true,
        }).notNull(),
        periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
        recipients: jsonb('recipients').$type<string[]>().notNull(),
        format: text('format').notNull(),
        sizeBytes: integer('size_bytes').default(0).notNull(),
        attempts: integer('attempts').default(1).notNull(),
        errorMessage: text('error_message'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('analytics_report_deliveries_config_period_uniq').on(
            table.configId,
            table.periodStart
        ),
        index('analytics_report_deliveries_config_created_idx').on(
            table.configId,
            table.createdAt
        ),
        index('analytics_report_deliveries_status_idx').on(table.status),
    ]
)

export type ReportDeliveryRow = typeof analyticsReportDeliveries.$inferSelect
export type NewReportDeliveryRow = typeof analyticsReportDeliveries.$inferInsert
