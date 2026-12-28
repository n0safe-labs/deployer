import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The platform's AI kill switch (C10), owned by identity; the BFF reaches it
 * through identity's peer-only internal contract.
 *
 * ── WHY A STATE ROW AND NOT AN ENV FLAG ────────────────────────────────────
 * `AI_DISABLED=true` is the deployment-level stop: it exists for an operator who
 * cannot reach the console. The row is the day-to-day control: an on-call lead
 * turns the assistant off during an incident without editing a deployment or
 * waiting for a restart, and the screen can say WHO turned it off and WHY.
 * Both are hard stops; the row can never re-enable what the environment
 * disabled.
 *
 * ── WHY ONE ROW AND WHY A MISSING ROW MEANS ENABLED ────────────────────────
 * There is one platform, so there is one control. A missing row is the factory
 * state (enabled) rather than an error: a fresh database has never had an
 * operator express an opinion. The migration seeds the row so the first read is
 * a plain select, and `ON CONFLICT DO NOTHING` makes a restore that already has
 * it a no-op.
 */
export const aiRuntimeControls = pgTable('ai_runtime_control', {
    /** The singleton key; only `global` is written. */
    id: text('id').primaryKey().default('global'),
    enabled: boolean('enabled').notNull().default(true),
    /** The operator's sentence, shown beside the switch. */
    reason: text('reason'),
    /** Who flipped it; null for the seeded factory row. */
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
})

export type AiRuntimeControlRow = typeof aiRuntimeControls.$inferSelect
export type NewAiRuntimeControlRow = typeof aiRuntimeControls.$inferInsert
