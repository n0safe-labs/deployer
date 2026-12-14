import {
    boolean,
    index,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { maintenanceWindows } from './notifications'

/**
 * The fault/suppression ledger for maintenance windows.
 *
 * One row per dispatch decision (not per channel): the dispatcher writes it at
 * the maintenance suppression point, whether the event was actually suppressed
 * (`suppressed = true`, a suppressible fault/recovery during a window) or a hard
 * failure was delivered instead (`suppressed = false`, the window was active but
 * the event type may never be silenced — see `maintenance-rules.ts`).
 *
 * `windowId` is nullable with `ON DELETE SET NULL` and `windowName` is a snapshot,
 * so deleting a window never rewrites history: the ledger keeps explaining why a
 * page stayed silent (or why it rang) after the window itself is gone.
 *
 * The scope ids are `text`, not foreign keys: they are the ids the EVENT carried
 * (a Swarm node id lives outside Postgres, and an escalation's service id comes
 * from its resource key), so the ledger records evidence, not relations.
 */
export const maintenanceWindowSuppressions = pgTable(
    'maintenance_window_suppressions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The window that decided; null after the window is deleted (history survives). */
        windowId: uuid('window_id').references(() => maintenanceWindows.id, {
            onDelete: 'set null',
        }),
        /** Snapshot of the window's name at decision time. */
        windowName: text('window_name').notNull(),
        /** The outbox envelope id this decision was about. */
        eventId: text('event_id').notNull(),
        eventType: text('event_type').notNull(),
        /** `maintenanceSuppressionCategoryOf(eventType)`: fault | recovery | hard | unknown. */
        category: text('category', {
            enum: ['fault', 'recovery', 'hard', 'unknown'],
        }).notNull(),
        /** The deciding window's scope. */
        scope: text('scope', {
            enum: ['platform', 'project', 'service', 'node'],
        }).notNull(),
        projectId: text('project_id'),
        serviceId: text('service_id'),
        nodeId: text('node_id'),
        /** The same sentence the delivery rows carry (or the not-suppressible policy reason). */
        reason: text('reason').notNull(),
        /** True = suppressed by the window; false = hard failure delivered instead. */
        suppressed: boolean('suppressed').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('maintenance_window_suppressions_window_idx').on(table.windowId),
        index('maintenance_window_suppressions_created_idx').on(
            table.createdAt
        ),
        index('maintenance_window_suppressions_window_created_idx').on(
            table.windowId,
            table.createdAt
        ),
        index('maintenance_window_suppressions_suppressed_created_idx').on(
            table.suppressed,
            table.createdAt
        ),
    ]
)

export type MaintenanceWindowSuppressionRow =
    typeof maintenanceWindowSuppressions.$inferSelect
