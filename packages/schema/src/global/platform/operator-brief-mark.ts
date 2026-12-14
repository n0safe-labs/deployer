import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * The operator brief's last-seen mark (migration 0222).
 *
 * ── WHY ONE ROW PER PERSON ───────────────────────────────────────────────────
 * The brief answers "what changed since I was last here" for ONE operator.
 * The mark is that person's own watermark: keyed by `user_id` alone (no
 * organization, no project), because a visit is a visit — the operator
 * returns to the board and wants every delta since then, across the
 * platform they can see, not a mark per tenant they happen to switch
 * between.
 *
 * ── WHY THE MARK IS SERVER-STAMPED ───────────────────────────────────────────
 * `last_seen_at` is written only by the brief's `ack` procedure, with the
 * server's clock at the moment the ack runs. The contract takes no client
 * timestamp, so a stale tab or a skewed laptop clock can neither rewind
 * the mark (resurrecting already-seen deltas) nor fast-forward it (hiding
 * deltas that arrived while the operator was away).
 *
 * ── WHY NO ROW MEANS FIRST VISIT ─────────────────────────────────────────────
 * The absence of a row is the first-visit fact. The brief reports it as
 * such instead of inventing a window from the epoch (which would dump the
 * platform's whole history on a new operator) or from a browser's
 * `localStorage` (which a cleared profile would reset, and a second device
 * would never see). Deleting the person deletes the mark (`cascade`);
 * deleting the mark is how a first visit happens again.
 *
 * The ownership registry entry (`operator_brief_marks: bff`) and the
 * platform barrel export land with the integration snippet (see the E05
 * report), exactly as `saved_views` did in D06.
 */
export const operatorBriefMarks = pgTable('operator_brief_marks', {
    /** The operator the mark belongs to; one row per person. */
    userId: text('user_id')
        .primaryKey()
        .references(() => user.id, { onDelete: 'cascade' }),
    /** When this operator last acknowledged the brief (server clock, via `ack`). */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    /** Last write of the row; `ack` upserts both stamps together. */
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
})

export type OperatorBriefMarkRow = typeof operatorBriefMarks.$inferSelect
export type NewOperatorBriefMarkRow = typeof operatorBriefMarks.$inferInsert
