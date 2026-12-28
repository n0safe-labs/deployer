import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    numeric,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { aiSuggestions } from './ai-suggestion'

/**
 * The AI usage ledger (C10), owned by identity; the BFF reaches it through
 * identity's peer-only contract.
 *
 * ── WHY ONE ROW PER ATTEMPT, INCLUDING THE ONES THAT NEVER LEFT THE BOX ────
 * "How much has the assistant cost this month" and "why did it refuse" are the
 * same ledger read from two angles. A refusal before any provider call is still
 * an attempt the operator made: recording it with zero/null tokens (not a
 * missing row) keeps the counts honest and lets the screen explain the kill
 * switch without a second table. The row is written even when the provider
 * failed, because a failed request still consumed latency and may still have
 * been billed.
 *
 * ── WHY COST AND TOKENS ARE NULLABLE ───────────────────────────────────────
 * Usage reporting is optional in both wire formats, and a price is a platform
 * choice that may not exist yet. A NULL is the only truthful value; a 0 would
 * read as a measured free request. The summary keeps the distinction: it
 * reports how many attempts had unknown tokens rather than summing NULLs into
 * a number.
 *
 * ── WHY THE SUGGESTION LINK IS NULLABLE ────────────────────────────────────
 * An attempt can fail before a suggestion row exists (unconfigured provider) or
 * after one already does (the refusal row). `ON DELETE SET NULL` keeps the
 * ledger append-only if a suggestion is removed by retention; the attempt is
 * never deleted with it.
 */

/** What happened to one attempt. `refused` is deliberate, `failed` is not. */
export const aiUsageOutcomes = ['succeeded', 'refused', 'failed'] as const

export type AiUsageOutcome = (typeof aiUsageOutcomes)[number]

export const aiUsageEvents = pgTable(
    'ai_usage_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The suggestion this attempt produced, when it produced one. */
        suggestionId: uuid('suggestion_id').references(() => aiSuggestions.id, {
            onDelete: 'set null',
        }),
        actorId: text('actor_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        kind: text('kind').notNull(),
        provider: text('provider').notNull(),
        model: text('model').notNull(),
        /** Provider-reported usage; null when it reported none. */
        inputTokens: integer('input_tokens'),
        outputTokens: integer('output_tokens'),
        /** USD cost, null when tokens or price were unknown. Never a fake zero. */
        costUsd: numeric('cost_usd', {
            precision: 14,
            scale: 6,
            mode: 'number',
        }),
        latencyMs: integer('latency_ms').notNull(),
        outcome: text('outcome').$type<AiUsageOutcome>().notNull(),
        /** `ai_not_configured`, `ai_disabled`, `provider_refusal`, `provider_failed`. */
        refusalCode: text('refusal_code'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The platform/usage window reads newest first.
        index('ai_usage_events_created_idx').on(table.createdAt),
        // "What did this person spend?" and their recent attempts.
        index('ai_usage_events_actor_created_idx').on(
            table.actorId,
            table.createdAt
        ),
        // The detail of one suggestion's attempts.
        index('ai_usage_events_suggestion_idx').on(table.suggestionId),
        check(
            'ai_usage_events_outcome_check',
            sql`${table.outcome} in ('succeeded', 'refused', 'failed')`
        ),
    ]
)

export type AiUsageEventRow = typeof aiUsageEvents.$inferSelect
export type NewAiUsageEventRow = typeof aiUsageEvents.$inferInsert
