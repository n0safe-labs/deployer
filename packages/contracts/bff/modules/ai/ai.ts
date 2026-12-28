import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'

import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils'

/**
 * AI-assisted operations — advisory answers grounded in the platform's own read models.
 *
 * ── WHAT THIS NAMESPACE IS ALLOWED TO DO ────────────────────────────────────
 * It answers three questions an operator actually asks during an incident:
 * "summarize this incident", "why did this release fail", "what should I do
 * next". It is ADVISORY ONLY: it never deploys, retries, rolls back, edits a
 * secret or acknowledges anything. The only write it performs is its own
 * suggestion and usage ledger.
 *
 * ── WHY THE EVIDENCE IS SERVER-SIDE ─────────────────────────────────────────
 * A client could send its own "here is what the incident looked like" text, and
 * the screen could then be tricked into asking the model about evidence the
 * platform never observed. Instead the request names an incident or a release
 * and the BFF reads those through the same services the screens read, labels
 * each block with its source, redacts it, and only then calls the provider.
 * The one place a caller supplies text is a bounded, redacted log excerpt, and
 * it is validated by character count here and by line count on the server.
 *
 * ── WHY EVERY REFUSAL IS A TYPED CODE ───────────────────────────────────────
 * "No provider configured" is not a 500, "the switch is off" is not a 404, and
 * "the provider declined" is not an empty answer. Each has its own code, status
 * and payload so the screen can explain the degradation and offer the manual
 * path. The codes are declared beside the standard domain errors; the throw
 * sites live in the module (`AI_*` mirrors the fleet node-scope pattern).
 *
 * Every exported symbol is prefixed `ai` (`index.ts` re-exports with `export *`).
 */

// ── Refusals ────────────────────────────────────────────────────────────────

/** The four reasons the assistant can decline. */
export const aiRefusalReasonSchema = z.enum([
    'ai_not_configured',
    'ai_disabled',
    'ai_input_too_large',
    'ai_provider_failed',
])
export type AiRefusalReason = z.output<typeof aiRefusalReasonSchema>

/**
 * The refusal payload.
 *
 * It extends the standard product-domain payload so a client that already reads
 * `code`/`message`/`correlationId` keeps working, and adds the two facts this
 * feature needs: which refusal it is, and a bounded machine detail (for example
 * `provider_refusal` or `timeout`) that never contains provider output.
 */
export const aiRefusalPayloadSchema = standardDomainErrorPayloadSchema.extend({
    reason: aiRefusalReasonSchema,
    /** A machine-safe subclass; never provider text and never a secret. */
    detail: z.string().max(200).optional(),
})
export type AiRefusalPayload = z.output<typeof aiRefusalPayloadSchema>

export const aiNotConfiguredCode = 'AI_NOT_CONFIGURED'
export const aiDisabledCode = 'AI_DISABLED'
export const aiInputTooLargeCode = 'AI_INPUT_TOO_LARGE'
export const aiProviderFailedCode = 'AI_PROVIDER_FAILED'

type RefusalBuilder = (code?: string) => ErrorDefinitionBuilder

/**
 * One custom refusal, declared with the same triple the throw site uses.
 *
 * The statuses are chosen so a client can branch without parsing a message:
 * 424 when the platform lacks the dependency, 409 when the switch is the
 * current state, 400 when the request itself is too large, and 502 when the
 * provider failed. The four codes are distinct from the standard set, so a
 * single `.errors()` can carry both without a merge conflict.
 */
function aiRefusal(
    e: RefusalBuilder,
    code: string,
    status: number,
    message: string
) {
    return e(code).message(message).status(status).data(aiRefusalPayloadSchema)
}

/** The standard product errors plus the four AI refusals. */
function aiErrorContracts(e: RefusalBuilder) {
    return [
        ...standardDomainErrorContracts(e),
        aiRefusal(
            e,
            aiNotConfiguredCode,
            424,
            'The AI assistant is not configured (no provider, model or key).'
        ),
        aiRefusal(
            e,
            aiDisabledCode,
            409,
            'The AI assistant is switched off on this platform.'
        ),
        aiRefusal(
            e,
            aiInputTooLargeCode,
            400,
            'The supplied question or log excerpt is too large.'
        ),
        aiRefusal(
            e,
            aiProviderFailedCode,
            502,
            'The AI provider did not answer.'
        ),
    ]
}

// ── Status ──────────────────────────────────────────────────────────────────

export const aiProviderSchema = z.enum(['openai', 'anthropic', 'local'])
export type AiProvider = z.output<typeof aiProviderSchema>

/** The configured prices, or null when an operator set none. Never a made-up zero. */
export const aiPricingSchema = z.object({
    inputPer1mUsd: z.number().nonnegative().nullable(),
    outputPer1mUsd: z.number().nonnegative().nullable(),
})
export type AiPricing = z.output<typeof aiPricingSchema>

/** The effective kill-switch state: the stored row and the environment, combined. */
export const aiControlViewSchema = z.object({
    /** False when EITHER the environment or the stored row disabled the assistant. */
    enabled: z.boolean(),
    /** The stored row's own value (a missing row reads as enabled). */
    storedEnabled: z.boolean(),
    /** `AI_DISABLED=true` is a hard stop the row cannot override. */
    envDisabled: z.boolean(),
    /** Why an operator turned it off; null when nobody wrote a reason. */
    reason: z.string().nullable(),
    updatedBy: z.string().nullable(),
    updatedAt: z.string().nullable(),
})
export type AiControlView = z.output<typeof aiControlViewSchema>

export const aiStatusSchema = z.object({
    /** True when a provider, model and (where required) key are all present. */
    configured: z.boolean(),
    provider: aiProviderSchema.nullable(),
    model: z.string().nullable(),
    /** The resolved endpoint, so an operator can see where traffic would go. */
    baseUrl: z.string().nullable(),
    /** Whether a key is present. The key itself is NEVER in this payload. */
    keyPresent: z.boolean(),
    timeoutMs: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(),
    pricing: aiPricingSchema,
    control: aiControlViewSchema,
    /** True only when configured AND both switches are on. */
    canSuggest: z.boolean(),
    /** Human-safe reasons the assistant cannot answer right now; empty when it can. */
    degradation: z.array(z.string()),
    /** Configuration problems, named without echoing any value. */
    problems: z.array(z.string()),
    generatedAt: z.string(),
})
export type AiStatus = z.output<typeof aiStatusSchema>

// ── Suggestions ─────────────────────────────────────────────────────────────

export const aiSuggestionKindSchema = z.enum([
    'incident_summary',
    'failure_explanation',
    'runbook_step',
])
export type AiSuggestionKind = z.output<typeof aiSuggestionKindSchema>

export const aiSuggestionInputKindSchema = z.enum([
    'incident',
    'release',
    'logs',
])
export type AiSuggestionInputKind = z.output<typeof aiSuggestionInputKindSchema>

export const aiSuggestionStatusSchema = z.enum([
    'succeeded',
    'refused',
    'failed',
])
export type AiSuggestionStatus = z.output<typeof aiSuggestionStatusSchema>

/** The exact references a request carried; never the raw excerpt. */
export const aiSuggestionInputRefSchema = z.object({
    incidentId: z.string().optional(),
    releaseId: z.string().optional(),
    /** Hex SHA-256 of the sanitized question, null when the caller asked nothing. */
    questionHash: z.string().nullable(),
    logExcerptChars: z.number().int().nonnegative().optional(),
    logExcerptHash: z.string().optional(),
    logExcerptTruncated: z.boolean().optional(),
})
export type AiSuggestionInputRef = z.output<typeof aiSuggestionInputRefSchema>

/** One labelled grounding block, exactly as the model received it (sanitized). */
export const aiEvidenceSchema = z.object({
    source: z.string(),
    label: z.string(),
    text: z.string(),
})
export type AiEvidence = z.output<typeof aiEvidenceSchema>

export const aiSuggestionSchema = z.object({
    id: z.uuid(),
    kind: aiSuggestionKindSchema,
    inputKind: aiSuggestionInputKindSchema,
    inputRef: aiSuggestionInputRefSchema,
    inputHash: z.string(),
    provider: z.string(),
    model: z.string(),
    status: aiSuggestionStatusSchema,
    refusalCode: z.string().nullable(),
    suggestion: z.string().nullable(),
    evidence: z.array(aiEvidenceSchema).nullable(),
    promptChars: z.number().int().nonnegative(),
    /** How many secret-shaped spans were removed before the provider saw the text. */
    redactionCount: z.number().int().nonnegative(),
    /** True when the line bound dropped excerpt lines or the prompt was cut to fit. */
    truncated: z.boolean(),
    promptHash: z.string().nullable(),
    /** Provider-reported usage; null when it reported none. */
    promptTokens: z.number().int().nonnegative().nullable(),
    completionTokens: z.number().int().nonnegative().nullable(),
    latencyMs: z.number().int().nonnegative(),
    /** USD; null when tokens or a price were unknown. */
    costUsd: z.number().nonnegative().nullable(),
    createdAt: z.string(),
})
export type AiSuggestion = z.output<typeof aiSuggestionSchema>

/**
 * The request.
 *
 * `kind` selects which reference is required; the refinements below are the
 * whole rule set, so the server does not have to guess a precedence between two
 * references. The optional question is bounded because it is the only free text
 * besides the excerpt, and both bounds are repeated server-side (a client is
 * not a validator).
 */
export const aiSuggestInputSchema = z
    .object({
        kind: aiSuggestionKindSchema,
        /** Required by `incident_summary` and accepted by `runbook_step`. */
        incidentId: z.string().trim().min(1).max(300).optional(),
        /** Required (or replaced by `logExcerpt`) by `failure_explanation`. */
        releaseId: z.uuid().optional(),
        /** The screen's excerpt from the existing log read model; bounded here. */
        logExcerpt: z.string().min(1).max(12_000).optional(),
        /** The operator's own question about the evidence. */
        question: z.string().trim().min(1).max(2_000).optional(),
    })
    .superRefine((input, ctx) => {
        const fail = (message: string, path: string[]) => {
            ctx.addIssue({ code: 'custom', message, path })
        }
        const hasIncident = input.incidentId !== undefined
        const hasRelease = input.releaseId !== undefined
        const hasExcerpt = input.logExcerpt !== undefined

        if (input.kind === 'incident_summary') {
            if (!hasIncident)
                fail('An incident id is required.', ['incidentId'])
            if (hasRelease)
                fail('This question does not take a release.', ['releaseId'])
            if (hasExcerpt)
                fail('This question does not take a log excerpt.', [
                    'logExcerpt',
                ])
            return
        }

        if (input.kind === 'failure_explanation') {
            if (hasIncident)
                fail('This question does not take an incident.', ['incidentId'])
            if (hasRelease === hasExcerpt)
                fail(
                    'Name exactly one reference: a release or a log excerpt.',
                    hasRelease ? ['logExcerpt'] : ['releaseId']
                )
            return
        }

        // runbook_step: one incident or one release, never both and never an excerpt.
        if (hasExcerpt)
            fail('This question does not take a log excerpt.', ['logExcerpt'])
        if (hasIncident === hasRelease)
            fail(
                'Name exactly one reference: an incident or a release.',
                hasRelease ? ['releaseId'] : ['incidentId']
            )
    })
export type AiSuggestInput = z.output<typeof aiSuggestInputSchema>

export const aiSuggestionListQuerySchema = z.object({
    kind: aiSuggestionKindSchema.optional(),
    inputKind: aiSuggestionInputKindSchema.optional(),
    /** Only suggestions about one release (matched inside the stored input ref). */
    releaseId: z.uuid().optional(),
    /** Only suggestions about one incident. */
    incidentId: z.string().trim().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})
export type AiSuggestionListQuery = z.output<typeof aiSuggestionListQuerySchema>

export const aiSuggestionListSchema = z.object({
    items: z.array(aiSuggestionSchema),
    meta: z.object({
        total: z.number().int().nonnegative(),
        limit: z.number().int().positive(),
        offset: z.number().int().nonnegative(),
        hasMore: z.boolean(),
    }),
    /** Always the caller's own rows: there is no cross-person list. */
    generatedAt: z.string(),
})
export type AiSuggestionList = z.output<typeof aiSuggestionListSchema>

// ── Usage ───────────────────────────────────────────────────────────────────

export const aiUsageOutcomeSchema = z.enum(['succeeded', 'refused', 'failed'])
export type AiUsageOutcome = z.output<typeof aiUsageOutcomeSchema>

export const aiUsageEventSchema = z.object({
    id: z.uuid(),
    suggestionId: z.uuid().nullable(),
    kind: z.string(),
    provider: z.string(),
    model: z.string(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    /** USD; null when tokens or a price were unknown. */
    costUsd: z.number().nonnegative().nullable(),
    latencyMs: z.number().int().nonnegative(),
    outcome: aiUsageOutcomeSchema,
    refusalCode: z.string().nullable(),
    createdAt: z.string(),
})
export type AiUsageEvent = z.output<typeof aiUsageEventSchema>

/**
 * Totals over the window.
 *
 * `inputTokens`/`outputTokens`/`costUsd` are null when ANY included attempt had
 * an unknown value: a sum that silently ignored the unknowns would report a
 * confident undercount. The `unknown*Attempts` counts say how many were unknown
 * so the screen can show "unknown for 3 of 12" instead of a fake zero.
 */
export const aiUsageTotalsSchema = z.object({
    attempts: z.number().int().nonnegative(),
    succeeded: z.number().int().nonnegative(),
    refused: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    costUsd: z.number().nonnegative().nullable(),
    unknownTokenAttempts: z.number().int().nonnegative(),
    unknownCostAttempts: z.number().int().nonnegative(),
})
export type AiUsageTotals = z.output<typeof aiUsageTotalsSchema>

export const aiUsageQuerySchema = z.object({
    /** Defaults to the last 30 days on the server. */
    since: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type AiUsageQuery = z.output<typeof aiUsageQuerySchema>

export const aiUsageSchema = z.object({
    totals: aiUsageTotalsSchema,
    /** Recent attempts, newest first. */
    recent: z.array(aiUsageEventSchema),
    /** True when the summary window hit its row cap; totals describe the bounded window. */
    bounded: z.boolean(),
    /** Whether an input AND output price are configured. */
    priced: z.boolean(),
    /** The window the totals describe. */
    since: z.string(),
    generatedAt: z.string(),
})
export type AiUsage = z.output<typeof aiUsageSchema>

// ── Kill switch ─────────────────────────────────────────────────────────────

export const aiControlSetSchema = z.object({
    enabled: z.boolean(),
    /** The sentence the screen shows beside the switch. */
    reason: z.string().trim().min(1).max(500).optional(),
})
export type AiControlSet = z.output<typeof aiControlSetSchema>

// ── Procedures ──────────────────────────────────────────────────────────────

const aiStatusOps = standard.zod(aiStatusSchema, 'aiStatus')

/**
 * Provider/model facts and both switch states. The key is never returned.
 *
 * `.list()` (GET without path params), not `.read()`: `.read()` adds the CRUD
 * `params.id` envelope member, and this query-only route has no placeholder to
 * fill, so the OpenAPI codec's `params: undefined` failed validation with 400.
 */
export const aiStatusContract = aiStatusOps
    .list()
    .path('/ai/status')
    // An explicit empty query keeps the envelope object and accepts both `{}` and `{ query: {} }`.
    .input((b) => b.query(z.object({})))
    .output(aiStatusSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiSuggestOps = standard.zod(aiSuggestionSchema, 'aiSuggestion')

/** Ask one of the three questions. Persists the answer (or the refusal). */
export const aiSuggestContract = aiSuggestOps
    .create()
    .path('/ai/suggest')
    .input((b) => b.body(aiSuggestInputSchema))
    .output(aiSuggestionSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiSuggestionListOps = standard.zod(
    aiSuggestionListSchema,
    'aiSuggestionList'
)

/** The caller's own recent suggestions. A row is never visible to another person. */
export const aiSuggestionListContract = aiSuggestionListOps
    .list()
    .path('/ai/suggestions')
    .input((b) => b.query(aiSuggestionListQuerySchema))
    .output(aiSuggestionListSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiSuggestionGetOps = standard.zod(aiSuggestionSchema, 'aiSuggestionGet')

/** One suggestion, only if the caller is its actor. */
export const aiSuggestionGetContract = aiSuggestionGetOps
    .read({ idFieldName: 'suggestionId', idSchema: z.uuid() })
    .path('/ai/suggestions/{suggestionId}')
    .input((b) =>
        b.params((p) => p`/ai/suggestions/${p('suggestionId', z.uuid())}`)
    )
    .output(aiSuggestionSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiUsageOps = standard.zod(aiUsageSchema, 'aiUsage')

/** The caller's own token/cost ledger summary and recent attempts. */
export const aiUsageContract = aiUsageOps
    .list()
    .path('/ai/usage')
    .input((b) => b.query(aiUsageQuerySchema))
    .output(aiUsageSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiControlOps = standard.zod(aiControlViewSchema, 'aiControl')

/** The effective switch state: available to anyone who may use the assistant. */
export const aiControlContract = aiControlOps
    .list()
    .path('/ai/control')
    .input((b) => b.query(z.object({})))
    .output(aiControlViewSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

const aiControlSetOps = standard.zod(aiControlViewSchema, 'aiControlSet')

/** Turn the assistant off or on. Platform administrators only. */
export const aiControlSetContract = aiControlSetOps
    .create()
    .path('/ai/control')
    .input((b) => b.body(aiControlSetSchema))
    .output(aiControlViewSchema)
    .errors((e) => aiErrorContracts(e))
    .build()

export const aiContract = oc.meta(openapi({ tags: ['AI'] })).router({
    status: aiStatusContract,
    suggest: aiSuggestContract,
    suggestions: aiSuggestionListContract,
    suggestion: aiSuggestionGetContract,
    usage: aiUsageContract,
    control: aiControlContract,
    controlSet: aiControlSetContract,
})

export type AiContract = typeof aiContract
