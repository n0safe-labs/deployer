import {
    bigint,
    bigserial,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * A retention checkpoint: the durable proof of where the pruned prefix ended.
 *
 * ── WHY A CHECKPOINT AND NOT A TOMBSTONE ROW ────────────────────────────────
 * Retention deletes the oldest events, so the first retained event's `prev_hash`
 * points at a row that no longer exists. The checkpoint records the last pruned
 * row's id and hash; verification accepts that hash as the window's anchor. The
 * checkpoint hash covers the cutoff, the last pruned id/hash, the count and the
 * PREVIOUS checkpoint hash, so checkpoints themselves form a chain: editing one,
 * deleting one in the middle, or dropping the newest leaves evidence.
 *
 * ── WHY NOT A FOREIGN KEY ───────────────────────────────────────────────────
 * `last_pruned_id` names a row that this feature deletes. A foreign key would
 * either block the delete or cascade the checkpoint away, which is precisely the
 * evidence retention must keep.
 */
export const platformAuditCheckpoints = pgTable(
    'platform_audit_checkpoints',
    {
        /** Insertion order: checkpoints are verified in this order. */
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** The age boundary the prune used; events strictly older were candidates. */
        cutoff: timestamp('cutoff', { withTimezone: true }).notNull(),
        /** The highest event id the prune removed. */
        lastPrunedId: bigint('last_pruned_id', { mode: 'number' }).notNull(),
        /** That event's stored hash; the retained chain's first event points at it. */
        lastPrunedHash: text('last_pruned_hash').notNull(),
        /** How many events this checkpoint covers. */
        prunedCount: bigint('pruned_count', { mode: 'number' }).notNull(),
        /** SHA-256 over the canonical checkpoint fields + the previous checkpoint hash. */
        checkpointHash: text('checkpoint_hash').notNull(),
        /** The previous checkpoint's hash; null only for the first checkpoint. */
        previousCheckpointHash: text('previous_checkpoint_hash'),
        /** When the checkpoint was written (metadata, not covered by the hash). */
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        /** Two different checkpoints must not share a hash. */
        uniqueIndex('platform_audit_checkpoints_hash_uniq').on(
            table.checkpointHash
        ),
        /** Verification walks checkpoints in insertion order. */
        index('platform_audit_checkpoints_id_idx').on(table.id),
        /** A retained first row names this hash; lookup is by hash. */
        index('platform_audit_checkpoints_last_pruned_hash_idx').on(
            table.lastPrunedHash
        ),
    ]
)
