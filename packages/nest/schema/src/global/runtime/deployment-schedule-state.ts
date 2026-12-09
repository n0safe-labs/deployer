import {
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '@deployer/nest-schema/global/project/deployment'

/**
 * The schedule trigger's durable position for one service.
 *
 * `services.provider_config` holds the saved release policy (`releaseMode`,
 * `releaseSchedule`, `releaseTimezone`, `releaseCatchUp`). This table holds only what the
 * clock has already done with that policy: the last occurrence it acted on, what happened,
 * and when it intends to wake again. Keeping the two apart means a policy edit never has to
 * fight a state row, and a state row is meaningless without the service it belongs to.
 *
 * The unique `service_id` is the idempotency key: one service has one schedule cursor, no
 * matter how many replicas tick.
 */
export const deploymentScheduleStates = pgTable(
    'deployment_schedule_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .unique()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Stable ISO key of the last occurrence acted on, e.g. `2026-12-09T03:00:00.000Z`. */
        lastSlot: text('last_slot'),
        /** When the clock last acted (deployed, skipped or failed); the next anchor. */
        lastRunAt: timestamp('last_run_at'),
        /** The deployment a successful dispatch produced. */
        lastDeploymentId: uuid('last_deployment_id'),
        /** `deployed`, `skipped` or `failed`; null until the first decision. */
        lastOutcome: text('last_outcome').$type<DeploymentScheduleOutcome>(),
        /** Why a skip or failure happened, written for an operator. */
        lastReason: text('last_reason'),
        /** The occurrence the clock intends to act on next; null when none is computed. */
        nextRunAt: timestamp('next_run_at'),
        /** Optimistic concurrency, matching the other runtime state tables. */
        rowVersion: integer('row_version').default(0).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // The due scan orders by the intended wake and reads a service's row directly.
        index('deployment_schedule_states_next_run_at_idx').on(table.nextRunAt),
    ]
)

export type DeploymentScheduleOutcome = 'deployed' | 'skipped' | 'failed'

export type DeploymentScheduleStateRow =
    typeof deploymentScheduleStates.$inferSelect
export type NewDeploymentScheduleStateRow =
    typeof deploymentScheduleStates.$inferInsert
