import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    numeric,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * The persisted AI suggestions (C10), owned by identity; the BFF composes the
 * assistant and reaches these rows through identity's peer-only contract.
 *
 * ── WHY A SUGGESTION IS A ROW AND NOT A STREAM ─────────────────────────────
 * The assistant is advisory: it never deploys, rolls back, edits a secret or
 * answers on the operator's behalf. What it produced is therefore EVIDENCE, and
 * evidence has to survive the tab that asked for it: the operator reads the same
 * suggestion an hour later, quotes it in an incident review, or compares it with
 * what actually happened. A row per request — including the refusals — is how
 * "the model said this, from that evidence, at that time" stays answerable.
 *
 * ── WHY THE EVIDENCE AND THE PROMPT ARE NOT STORED ─────────────────────────
 * The evidence stored here is the SANITIZED, labelled copy the model saw, minus
 * everything the redactor removed. The prompt itself is not stored: it is
 * reproducible from the stored evidence, the question hash and the character
 * count, while a raw prompt would duplicate a payload that may already have
 * carried a secret past one bug. `prompt_hash` is the comparison key for "was
 * this the same request", not a content archive.
 *
 * ── WHY `input_hash` IS SEPARATE FROM `prompt_hash` ───────────────────────
 * `input_hash` names the REQUEST (kind, ids, question hash) and is known before
 * any read or provider call, so a refusal that never reached a prompt still has
 * a stable identity. `prompt_hash` names the exact prompt that was sent; it is
 * null when no prompt existed. Two requests about one incident after its
 * timeline moved share an input hash and differ in prompt hash — which is what
 * makes "the answer changed because the evidence changed" visible.
 *
 * ── WHY TOKENS AND COST ARE NULLABLE ───────────────────────────────────────
 * A provider may omit usage, and an operator may not have configured a price.
 * Zero would claim a measurement that was never made; `null` says "unknown".
 * The usage ledger keeps the same rule, and the pricing function returns null
 * rather than inventing a number.
 */

/** The three questions the assistant is allowed to answer. */
export const aiSuggestionKinds = [
    'incident_summary',
    'failure_explanation',
    'runbook_step',
] as const

export type AiSuggestionKind = (typeof aiSuggestionKinds)[number]

/**
 * Which reference an input used. A request about a release and a request about
 * a pasted log excerpt are different kinds of evidence even when both answer a
 * failure question, so the screen can filter without decoding `input_ref`.
 */
export const aiSuggestionInputKinds = ['incident', 'release', 'logs'] as const

export type AiSuggestionInputKind = (typeof aiSuggestionInputKinds)[number]

/**
 * The lifecycle of one request.
 *
 * `refused` is a real outcome, not an error swallow: the assistant declined
 * (kill switch, unconfigured provider) or the provider declined (content
 * filter). It keeps `refusal_code` so the screen can explain why, and no
 * suggestion text.
 */
export const aiSuggestionStatuses = ['succeeded', 'refused', 'failed'] as const

export type AiSuggestionStatus = (typeof aiSuggestionStatuses)[number]

/**
 * The ids and hashes that identify the request.
 *
 * Deliberately not the raw excerpt: a pasted log line may contain a secret, and
 * the reason the excerpt was pasted is that the operator does not know which
 * line matters. Only its hash and length are stored; the sanitized evidence is
 * in `evidence`.
 */
export type AiSuggestionInputRef = {
    readonly incidentId?: string
    readonly releaseId?: string
    /** Hex SHA-256 of the sanitized question, `null` when the caller asked nothing. */
    readonly questionHash: string | null
    /** How many characters of log excerpt the caller supplied, before redaction. */
    readonly logExcerptChars?: number
    /** Hex SHA-256 of the excerpt as supplied, so the same paste is recognizable. */
    readonly logExcerptHash?: string
    /** True when the server cut the caller's excerpt down to its bound. */
    readonly logExcerptTruncated?: boolean
}

/** One labelled piece of grounding, exactly as the model received it (sanitized). */
export type AiSuggestionEvidence = {
    readonly source: string
    readonly label: string
    readonly text: string
}

export const aiSuggestions = pgTable(
    'ai_suggestions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        kind: text('kind').$type<AiSuggestionKind>().notNull(),
        inputKind: text('input_kind').$type<AiSuggestionInputKind>().notNull(),
        /** The exact ids/query hash of the request; never the raw excerpt. */
        inputRef: jsonb('input_ref').$type<AiSuggestionInputRef>().notNull(),
        /** SHA-256 of the canonical request; stable across evidence changes. */
        inputHash: text('input_hash').notNull(),
        /** The requesting person. A row is only ever read back by its actor. */
        actorId: text('actor_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /**
         * `none` when the refusal happened before a provider was resolved, so a
         * preflight refusal still has an honest, non-null provider fact.
         */
        provider: text('provider').notNull(),
        model: text('model').notNull(),
        status: text('status').$type<AiSuggestionStatus>().notNull(),
        /**
         * Why the assistant declined: `ai_not_configured`, `ai_disabled`,
         * `provider_refusal`, `provider_failed`. Null only when `succeeded`.
         */
        refusalCode: text('refusal_code'),
        /** The model's answer. Null unless `succeeded`. */
        suggestion: text('suggestion'),
        /** The sanitized, labelled evidence blocks the answer is grounded in. */
        evidence: jsonb('evidence').$type<AiSuggestionEvidence[]>(),
        /** The character count of the prompt that was built (system + user). */
        promptChars: integer('prompt_chars').notNull(),
        /** How many secret-shaped spans the redactor removed before the provider saw the text. */
        redactionCount: integer('redaction_count').notNull().default(0),
        /** True when the line bound dropped excerpt lines or the prompt was cut to fit. */
        truncated: boolean('truncated').notNull().default(false),
        /** SHA-256 of the prompt; null when no prompt was sent. */
        promptHash: text('prompt_hash'),
        /** Provider-reported usage; null when the provider reported none. */
        promptTokens: integer('prompt_tokens'),
        completionTokens: integer('completion_tokens'),
        /** Wall time of the request (including the refusal, which is near zero). */
        latencyMs: integer('latency_ms').notNull(),
        /** USD cost, null when tokens or price were unknown. Never a fake zero. */
        costUsd: numeric('cost_usd', {
            precision: 14,
            scale: 6,
            mode: 'number',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // "My recent suggestions", newest first.
        index('ai_suggestions_actor_created_idx').on(
            table.actorId,
            table.createdAt
        ),
        // "Has this request already been answered?" and the input filter.
        index('ai_suggestions_kind_hash_idx').on(
            table.inputKind,
            table.inputHash
        ),
        // Retention and the platform-wide recent list.
        index('ai_suggestions_created_idx').on(table.createdAt),
        // The lifecycle vocabulary is the contract's; the table only ever holds
        // these three words.
        check(
            'ai_suggestions_status_check',
            sql`${table.status} in ('succeeded', 'refused', 'failed')`
        ),
    ]
)

export type AiSuggestionRow = typeof aiSuggestions.$inferSelect
export type NewAiSuggestionRow = typeof aiSuggestions.$inferInsert
