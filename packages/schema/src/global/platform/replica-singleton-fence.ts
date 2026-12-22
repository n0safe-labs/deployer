import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Replica-safe singleton duty fences (0398, I07 feature 1).
 *
 * Each acquisition writes a new row with a strictly higher `epoch` for its
 * `duty`; `(duty, epoch)` is unique so a fencing token can never be reissued.
 * Only the row that is unreleased and unexpired is the current leader record.
 * A stale writer that presents an older epoch is refused with a typed fence
 * error instead of silently overwriting the newer leader's state.
 *
 * `duty` and `holder_id` are bounded text because they are stable identifiers
 * (a duty name and a replica id), never free-form payloads. The table is
 * platform-owned and intentionally has no tenant column.
 */
export const replicaSingletonFences = pgTable(
    'replica_singleton_fences',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        duty: text('duty').notNull(),
        holderId: text('holder_id').notNull(),
        epoch: integer('epoch').notNull(),
        acquiredAt: timestamp('acquired_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        releasedAt: timestamp('released_at', { withTimezone: true }),
    },
    (table) => [
        uniqueIndex('replica_singleton_fences_duty_epoch_uidx').on(
            table.duty,
            table.epoch
        ),
        index('replica_singleton_fences_duty_released_idx').on(
            table.duty,
            table.releasedAt
        ),
        check('replica_singleton_fences_epoch_check', sql`${table.epoch} > 0`),
        check(
            'replica_singleton_fences_duty_check',
            sql`char_length(${table.duty}) BETWEEN 1 AND 128`
        ),
        check(
            'replica_singleton_fences_holder_id_check',
            sql`char_length(${table.holderId}) BETWEEN 1 AND 128`
        ),
    ]
)

export type ReplicaSingletonFenceRow =
    typeof replicaSingletonFences.$inferSelect
export type ReplicaSingletonFenceInsert =
    typeof replicaSingletonFences.$inferInsert
