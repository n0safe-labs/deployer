import {
    doublePrecision,
    index,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * G10: persisted container metric history.
 *
 * The live container metrics stream is sampled about twice a second; keeping
 * every tick forever would grow without bound, so the runtime records a
 * throttled subset here and prunes rows past the retention window. A sample is
 * stored only when it was really measured — a failed read/write never invents
 * a zero row.
 *
 * Container, name and node ids are plain text (no FKs): a sample survives the
 * container it described, exactly like the runtime logs and activities.
 */
export const containerMetricSamples = pgTable(
    'container_metric_samples',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        containerId: text('container_id').notNull(),
        containerName: text('container_name'),
        nodeId: text('node_id'),
        cpu: doublePrecision('cpu').notNull(),
        memory: doublePrecision('memory').notNull(),
        networkRxKb: doublePrecision('network_rx_kb').notNull(),
        networkTxKb: doublePrecision('network_tx_kb').notNull(),
        ioReadKb: doublePrecision('io_read_kb').notNull(),
        ioWriteKb: doublePrecision('io_write_kb').notNull(),
        sampledAt: timestamp('sampled_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('container_metric_samples_container_sampled_idx').on(
            table.containerId,
            table.sampledAt
        ),
        index('container_metric_samples_sampled_at_idx').on(table.sampledAt),
    ]
)

export type ContainerMetricSampleRow =
    typeof containerMetricSamples.$inferSelect
export type NewContainerMetricSampleRow =
    typeof containerMetricSamples.$inferInsert
