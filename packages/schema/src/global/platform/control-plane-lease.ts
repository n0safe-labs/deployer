import {
    bigint,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
} from 'drizzle-orm/pg-core'

/**
 * The control-plane leases held by the API tier, one row per named singleton duty.
 *
 * ── WHAT THE ROW IS ─────────────────────────────────────────────────────────
 * `lease` is the duty name (`control-plane`, `fleet/status-check`, …) and the primary key: exactly one
 * holder per duty. `holder_id` names the process that took it, `epoch` is that process's fencing
 * counter for THIS duty, and `expires_at` is when a peer may treat the lease as abandoned.
 *
 * ── WHY THE EPOCH IS STORED ─────────────────────────────────────────────────
 * The advisory lock is the election; this table is the record peers and operators can read. The epoch
 * is what fences a stale writer: every successful acquisition increments it, so a process that lost
 * its session and kept working has a LOWER epoch than the new holder and its writes must be rejected.
 * An epoch of 0 means "not held". The counter is kept per lease, per process, and never reused.
 *
 * ── WHY RELEASED ROWS STAY ──────────────────────────────────────────────────
 * `released_at` is nullable and a released row is updated, never deleted: the last holder and the last
 * epoch are evidence of what happened. `metadata` is the recorder's small, non-secret annotation bag.
 *
 * This is PLATFORM bookkeeping, not tenant data: no `organization_id`.
 */
export const controlPlaneLeases = pgTable(
    'control_plane_leases',
    {
        /** The singleton duty name; also the election key. */
        lease: text('lease').primaryKey(),
        /** The process that currently (or last) held it: `<hostname>:<pid>` or a random UUID. */
        holderId: text('holder_id').notNull(),
        /** Fencing counter for this lease, incremented by every successful acquisition. */
        epoch: bigint('epoch', { mode: 'number' }).notNull().default(0),
        /** When the current/last holder acquired it. */
        acquiredAt: timestamp('acquired_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        /** When the holder last proved it was alive. */
        renewedAt: timestamp('renewed_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        /** Liveness deadline; a lease past this without a renewal is abandoned. */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        /** Set by `release`; null while (or if) the lease is still held. */
        releasedAt: timestamp('released_at', { withTimezone: true }),
        /** Small annotation bag (region, node id, …); never a secret. */
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
    },
    (table) => [index('control_plane_leases_holder_idx').on(table.holderId)]
)
