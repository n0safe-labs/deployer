import { Context, Effect } from 'effect'

import type {
    AiControlSet,
    AiControlView,
    AiSuggestion,
    AiSuggestionList,
    AiSuggestionListQuery,
    AiStatus,
    AiSuggestInput,
    AiUsage,
    AiUsageQuery,
} from '@deployer/bff-contracts/modules/ai'
import { standardErrorActions } from '@deployer/orpc-utils'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { IncidentService } from '../../inbox/services/incident.service'
import { ReleasesService } from '../../releases/services/releases.service'
import {
    callableAiConfig,
    resolveAiConfig,
    type AiRuntimeConfig,
} from '../ai.config'
import {
    aiDisabledError,
    aiInputTooLargeError,
    aiNotConfiguredError,
    aiProviderFailedError,
} from '../ai.errors'
import {
    incidentEvidence,
    logExcerptEvidence,
    releaseEvidence,
    sanitizeQuestion,
} from '../ai.evidence'
import {
    composeAiStatus,
    inputKindOf,
    priced,
    summarizeAiUsage,
    toAiControlView,
    toAiSuggestion,
    toAiUsageEvent,
} from '../ai.model'
import { AiEnvPort, envSourceOf } from '../ai.ports'
import { estimateAiCostUsd } from '../ai.pricing'
import { buildAiPrompt, sha256Hex } from '../ai.prompt'
import { buildAiProviderRequest, parseAiProviderResponse } from '../ai.provider'
import { boundAiLogExcerpt } from '../ai.redaction'
import { AiTransport } from '../ai.transport'
import { AiControlRepository } from '../repositories/ai-control.repository'
import {
    AiSuggestionRepository,
    type AiSuggestionRepositoryShape,
} from '../repositories/ai-suggestion.repository'
import {
    AiUsageRepository,
    type AiUsageRepositoryShape,
} from '../repositories/ai-usage.repository'

import type { AiSuggestionInputRef } from '@deployer/schema/global/platform/ai-suggestion'

/** One ledger window; a person cannot plausibly make more than this in 30 days. */
const USAGE_WINDOW_CAP = 500

/** The default usage window: a month is the FinOps question, not "ever". */
const USAGE_DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

/** The contract's bounds, re-checked because a service is also called by tests and future callers. */
const MAX_QUESTION_CHARS = 2_000
const MAX_EXCERPT_CHARS = 12_000

const MAX_EXCERPT_LINES = 200

/**
 * Where the prompt's evidence comes from.
 *
 * ── WHY THE SERVICE READS THROUGH THE EXISTING SERVICES ───────────────────
 * `IncidentService.get` and `ReleasesService.get`/`diagnose` are the same reads
 * the screens use: the runtime's access rule, the incident's per-source
 * degradation and the deterministic diagnosis all come along. A second read
 * would be a second answer, and the assistant must never disagree with the
 * strip the operator is looking at.
 *
 * ── WHY A FAILED DIAGNOSIS IS NOT FATAL ──────────────────────────────────
 * The release header and error are enough to explain a failure when the
 * diagnosis leg is down. The missing block is named in the evidence instead of
 * pretending there were no findings.
 */
function gatherEvidence(
    actorId: string,
    input: AiSuggestInput,
    excerpt: { readonly text: string; readonly truncated: boolean } | null
) {
    return Effect.gen(function* () {
        if (input.kind === 'incident_summary') {
            const incidents = yield* IncidentService
            const detail = yield* incidents.get(input.incidentId ?? '')
            return incidentEvidence(detail)
        }

        if (input.kind === 'failure_explanation') {
            if (input.releaseId === undefined) {
                return excerpt === null
                    ? { evidence: [], redactionCount: 0, truncated: false }
                    : logExcerptEvidence(excerpt.text)
            }
            const releases = yield* ReleasesService
            const detail = yield* releases.get(input.releaseId, actorId)
            const diagnosis = yield* Effect.matchEffect(
                releases.diagnose(input.releaseId),
                {
                    onFailure: () => Effect.succeed(null),
                    onSuccess: (value) => Effect.succeed(value),
                }
            )
            return releaseEvidence(detail, diagnosis)
        }

        // runbook_step: one incident or one release.
        if (input.incidentId !== undefined) {
            const incidents = yield* IncidentService
            const detail = yield* incidents.get(input.incidentId)
            return incidentEvidence(detail)
        }
        if (input.releaseId !== undefined) {
            const releases = yield* ReleasesService
            const detail = yield* releases.get(input.releaseId, actorId)
            const diagnosis = yield* Effect.matchEffect(
                releases.diagnose(input.releaseId),
                {
                    onFailure: () => Effect.succeed(null),
                    onSuccess: (value) => Effect.succeed(value),
                }
            )
            return releaseEvidence(detail, diagnosis)
        }
        return { evidence: [], redactionCount: 0, truncated: false }
    })
}

/** The canonical request identity: ids, hashes and counts only. */
function inputRefOf(
    input: AiSuggestInput,
    questionHash: string | null,
    excerpt: { readonly text: string; readonly truncated: boolean } | null
): AiSuggestionInputRef {
    return {
        ...(input.incidentId === undefined
            ? {}
            : { incidentId: input.incidentId }),
        ...(input.releaseId === undefined
            ? {}
            : { releaseId: input.releaseId }),
        questionHash,
        ...(input.logExcerpt === undefined
            ? {}
            : {
                  logExcerptChars: input.logExcerpt.length,
                  logExcerptHash: sha256Hex(input.logExcerpt),
                  logExcerptTruncated: excerpt?.truncated ?? false,
              }),
    }
}

/** Stable across evidence changes: only the request reference is hashed. */
function inputHashOf(input: AiSuggestInput, ref: AiSuggestionInputRef): string {
    return sha256Hex(
        JSON.stringify({
            kind: input.kind,
            incidentId: ref.incidentId ?? null,
            releaseId: ref.releaseId ?? null,
            questionHash: ref.questionHash,
            logExcerptHash: ref.logExcerptHash ?? null,
        })
    )
}

type LedgerDeps = {
    readonly suggestions: AiSuggestionRepositoryShape
    readonly usage: AiUsageRepositoryShape
    readonly actorId: string
    readonly kind: AiSuggestInput['kind']
    readonly inputKind: 'incident' | 'release' | 'logs'
    readonly config: AiRuntimeConfig
    readonly ref: AiSuggestionInputRef
    readonly inputHash: string
    readonly redactionCount: number
    readonly truncated: boolean
}

/**
 * Write the ledger rows for an attempt that produced no usable prompt.
 *
 * A ledger write failure is logged and swallowed: the operator's typed refusal
 * is the answer they need, and a storage outage must not turn "the assistant is
 * off" into an opaque 500. The swallowed failure is the one documented
 * degradation of this feature.
 */
function recordNoPrompt(
    deps: LedgerDeps,
    status: 'refused' | 'failed',
    refusalCode: string,
    latencyMs: number
) {
    return Effect.gen(function* () {
        const suggestion = yield* deps.suggestions
            .create({
                kind: deps.kind,
                inputKind: deps.inputKind,
                inputRef: deps.ref,
                inputHash: deps.inputHash,
                actorId: deps.actorId,
                provider: deps.config.provider ?? 'none',
                model: deps.config.model ?? 'none',
                status,
                refusalCode,
                suggestion: null,
                evidence: null,
                promptChars: 0,
                redactionCount: deps.redactionCount,
                truncated: deps.truncated,
                promptHash: null,
                promptTokens: null,
                completionTokens: null,
                latencyMs,
                costUsd: null,
            })
            .pipe(
                Effect.catch((error: StorageFailure) =>
                    Effect.logWarning(
                        `AI suggestion ledger write skipped: ${error._tag}`
                    ).pipe(Effect.as(null))
                )
            )
        yield* deps.usage
            .create({
                suggestionId: suggestion?.id ?? null,
                actorId: deps.actorId,
                kind: deps.kind,
                provider: deps.config.provider ?? 'none',
                model: deps.config.model ?? 'none',
                inputTokens: 0,
                outputTokens: 0,
                // No provider request happened: zero consumption, not an unknown.
                costUsd: 0,
                latencyMs,
                outcome: status,
                refusalCode,
            })
            .pipe(
                Effect.catch((error: StorageFailure) =>
                    Effect.logWarning(
                        `AI usage ledger write skipped: ${error._tag}`
                    )
                )
            )
        return yield* Effect.void
    })
}

/**
 * The assistant, as one service.
 *
 * ── WHY EVERY REFUSAL IS RECORDED BEFORE IT IS THROWN ────────────────────
 * A refusal is an outcome the screen must be able to explain later. The rows
 * are written first (best effort), then the typed error is yielded, so a caller
 * that retries sees the earlier attempt in `/ai/usage` instead of an
 * unexplained gap.
 *
 * ── WHY THERE IS NO ACTION PATH HERE ────────────────────────────────────
 * This class yields only read services, a transport, repositories and the
 * environment. There is no deploy, retry, rollback or secret client to call,
 * and an import audit in the spec pins that.
 */
class AiServiceImpl {
    /** Provider facts and both switch states. The key is never in the answer. */
    status() {
        return Effect.gen(function* () {
            const env = yield* AiEnvPort
            const controls = yield* AiControlRepository
            const config = resolveAiConfig(envSourceOf(env))
            const control = toAiControlView(
                yield* controls.get(),
                config.envDisabled
            )
            return composeAiStatus({
                config,
                control,
                callable: callableAiConfig(config),
                now: new Date(),
            }) satisfies AiStatus
        })
    }

    /** The effective kill-switch state, readable by anyone who may use the assistant. */
    control() {
        return Effect.gen(function* () {
            const env = yield* AiEnvPort
            const controls = yield* AiControlRepository
            const config = resolveAiConfig(envSourceOf(env))
            return toAiControlView(
                yield* controls.get(),
                config.envDisabled
            ) satisfies AiControlView
        })
    }

    /** Flip the switch. The environment remains a hard stop above this row. */
    controlSet(actorId: string, input: AiControlSet) {
        return Effect.gen(function* () {
            const env = yield* AiEnvPort
            const controls = yield* AiControlRepository
            const config = resolveAiConfig(envSourceOf(env))
            const row = yield* controls.set({
                enabled: input.enabled,
                reason: input.reason ?? null,
                updatedBy: actorId,
            })
            return toAiControlView(
                row,
                config.envDisabled
            ) satisfies AiControlView
        })
    }

    /**
     * Answer one question.
     *
     * Order of refusal: input size (400), then the two switches (409), then
     * configuration (424). A deployment that is switched off must not tell the
     * operator to configure a provider first; the switch is the state they set.
     */
    suggest(actorId: string, input: AiSuggestInput) {
        return Effect.gen(function* () {
            const startedAt = Date.now()
            const env = yield* AiEnvPort
            const controls = yield* AiControlRepository
            const suggestions = yield* AiSuggestionRepository
            const usage = yield* AiUsageRepository
            const transport = yield* AiTransport

            const hasIncident = input.incidentId !== undefined
            const hasRelease = input.releaseId !== undefined
            const hasExcerpt = input.logExcerpt !== undefined
            const malformed =
                (input.kind === 'incident_summary' && !hasIncident) ||
                (input.kind === 'failure_explanation' &&
                    hasRelease === hasExcerpt) ||
                (input.kind === 'runbook_step' && hasIncident === hasRelease)
            if (malformed) {
                return yield* Effect.fail(
                    standardErrorActions.BAD_REQUEST(
                        'Name exactly the reference this question requires.'
                    )
                )
            }

            const config = resolveAiConfig(envSourceOf(env))
            const control = toAiControlView(
                yield* controls.get(),
                config.envDisabled
            )
            const question = sanitizeQuestion(input.question)
            const excerpt =
                input.logExcerpt === undefined
                    ? null
                    : boundAiLogExcerpt(input.logExcerpt, MAX_EXCERPT_LINES)
            const ref = inputRefOf(input, question.questionHash, excerpt)
            const inputHash = inputHashOf(input, ref)
            const deps: LedgerDeps = {
                suggestions,
                usage,
                actorId,
                kind: input.kind,
                inputKind: inputKindOf(input),
                config,
                ref,
                inputHash,
                redactionCount: question.redactionCount,
                truncated: excerpt?.truncated ?? false,
            }

            if (
                input.question !== undefined &&
                input.question.length > MAX_QUESTION_CHARS
            ) {
                yield* recordNoPrompt(
                    deps,
                    'refused',
                    'ai_input_too_large',
                    Date.now() - startedAt
                )
                return yield* Effect.fail(
                    aiInputTooLargeError('question_too_large')
                )
            }
            if (
                input.logExcerpt !== undefined &&
                input.logExcerpt.length > MAX_EXCERPT_CHARS
            ) {
                yield* recordNoPrompt(
                    deps,
                    'refused',
                    'ai_input_too_large',
                    Date.now() - startedAt
                )
                return yield* Effect.fail(
                    aiInputTooLargeError('excerpt_too_large')
                )
            }

            if (config.envDisabled) {
                yield* recordNoPrompt(
                    deps,
                    'refused',
                    'ai_disabled',
                    Date.now() - startedAt
                )
                return yield* Effect.fail(aiDisabledError(null, true))
            }
            if (!control.storedEnabled) {
                yield* recordNoPrompt(
                    deps,
                    'refused',
                    'ai_disabled',
                    Date.now() - startedAt
                )
                return yield* Effect.fail(
                    aiDisabledError(control.reason, false)
                )
            }

            const callable = callableAiConfig(config)
            if (callable === null) {
                yield* recordNoPrompt(
                    deps,
                    'refused',
                    'ai_not_configured',
                    Date.now() - startedAt
                )
                return yield* Effect.fail(aiNotConfiguredError(config.problems))
            }

            const evidenceDraft = yield* gatherEvidence(actorId, input, excerpt)
            const prompt = buildAiPrompt({
                kind: input.kind,
                evidence: evidenceDraft.evidence,
                question: question.question,
            })
            const request = buildAiProviderRequest(callable, prompt)
            const redactionCount =
                question.redactionCount + evidenceDraft.redactionCount
            const truncated =
                excerpt?.truncated === true ||
                evidenceDraft.truncated ||
                prompt.truncated

            const exchange = yield* Effect.matchEffect(
                transport.post(request),
                {
                    onFailure: (failure) =>
                        Effect.succeed({ ok: false as const, failure }),
                    onSuccess: (response) =>
                        Effect.succeed({ ok: true as const, response }),
                }
            )

            const latencyMs = Date.now() - startedAt
            const outcome = exchange.ok
                ? parseAiProviderResponse(
                      callable,
                      exchange.response.status,
                      exchange.response.bodyText
                  )
                : null

            if (!exchange.ok || (outcome !== null && !outcome.ok)) {
                const failure = exchange.ok ? null : exchange.failure
                const kind =
                    outcome !== null && !outcome.ok ? outcome.kind : null
                const detail =
                    outcome !== null && !outcome.ok
                        ? outcome.detail
                        : (failure ?? 'network')
                const status =
                    outcome !== null && !outcome.ok ? outcome.status : null
                const refused = kind === 'refused'
                const suggestion = yield* suggestions
                    .create({
                        kind: input.kind,
                        inputKind: inputKindOf(input),
                        inputRef: ref,
                        inputHash,
                        actorId,
                        provider: callable.provider,
                        model: callable.model,
                        status: refused ? 'refused' : 'failed',
                        refusalCode: refused
                            ? 'provider_refusal'
                            : 'provider_failed',
                        suggestion: null,
                        evidence: [...evidenceDraft.evidence],
                        promptChars: prompt.promptChars,
                        redactionCount,
                        truncated,
                        promptHash: prompt.promptHash,
                        promptTokens: null,
                        completionTokens: null,
                        latencyMs,
                        costUsd: null,
                    })
                    .pipe(
                        Effect.catch((error: StorageFailure) =>
                            Effect.logWarning(
                                `AI suggestion ledger write skipped: ${error._tag}`
                            ).pipe(Effect.as(null))
                        )
                    )
                yield* usage
                    .create({
                        suggestionId: suggestion?.id ?? null,
                        actorId,
                        kind: input.kind,
                        provider: callable.provider,
                        model: callable.model,
                        inputTokens: null,
                        outputTokens: null,
                        costUsd: null,
                        latencyMs,
                        outcome: refused ? 'refused' : 'failed',
                        refusalCode: refused
                            ? 'provider_refusal'
                            : 'provider_failed',
                    })
                    .pipe(
                        Effect.catch((error: StorageFailure) =>
                            Effect.logWarning(
                                `AI usage ledger write skipped: ${error._tag}`
                            )
                        )
                    )
                return yield* Effect.fail(aiProviderFailedError(detail, status))
            }

            // The narrowing above is invisible to the compiler across the match.
            const answer =
                outcome !== null && outcome.ok ? outcome.answer : null
            if (answer === null) {
                return yield* Effect.fail(
                    aiProviderFailedError('malformed', null)
                )
            }

            const costUsd = estimateAiCostUsd({
                promptTokens: answer.usage.inputTokens,
                completionTokens: answer.usage.outputTokens,
                inputPer1mUsd: config.inputPer1mUsd,
                outputPer1mUsd: config.outputPer1mUsd,
            })
            const saved = yield* suggestions.create({
                kind: input.kind,
                inputKind: inputKindOf(input),
                inputRef: ref,
                inputHash,
                actorId,
                provider: callable.provider,
                model: callable.model,
                status: 'succeeded',
                refusalCode: null,
                suggestion: answer.text,
                evidence: [...evidenceDraft.evidence],
                promptChars: prompt.promptChars,
                redactionCount,
                truncated,
                promptHash: prompt.promptHash,
                promptTokens: answer.usage.inputTokens,
                completionTokens: answer.usage.outputTokens,
                latencyMs,
                costUsd,
            })
            yield* usage
                .create({
                    suggestionId: saved.id,
                    actorId,
                    kind: input.kind,
                    provider: callable.provider,
                    model: callable.model,
                    inputTokens: answer.usage.inputTokens,
                    outputTokens: answer.usage.outputTokens,
                    costUsd,
                    latencyMs,
                    outcome: 'succeeded',
                    refusalCode: null,
                })
                .pipe(
                    Effect.catch((error: StorageFailure) =>
                        Effect.logWarning(
                            `AI usage ledger write skipped: ${error._tag}`
                        )
                    )
                )
            return toAiSuggestion(saved) satisfies AiSuggestion
        })
    }

    /** The caller's own suggestions, newest first. */
    list(actorId: string, query: AiSuggestionListQuery) {
        return Effect.gen(function* () {
            const suggestions = yield* AiSuggestionRepository
            const page = yield* suggestions.list({
                actorId,
                kind: query.kind,
                inputKind: query.inputKind,
                releaseId: query.releaseId,
                incidentId: query.incidentId,
                limit: query.limit,
                offset: query.offset,
            })
            return {
                items: page.rows.map(toAiSuggestion),
                meta: {
                    total: page.total,
                    limit: query.limit,
                    offset: query.offset,
                    hasMore: query.offset + page.rows.length < page.total,
                },
                generatedAt: new Date().toISOString(),
            } satisfies AiSuggestionList
        })
    }

    /** One suggestion, only for its actor. A missing row is the same answer as someone else's. */
    get(actorId: string, id: string) {
        return Effect.gen(function* () {
            const suggestions = yield* AiSuggestionRepository
            const row = yield* suggestions.findForActor(actorId, id)
            if (row === null) {
                return yield* Effect.fail(
                    standardErrorActions.NOT_FOUND(
                        'That AI suggestion does not exist.'
                    )
                )
            }
            return toAiSuggestion(row) satisfies AiSuggestion
        })
    }

    /** The caller's own token/cost ledger. */
    usage(actorId: string, query: AiUsageQuery) {
        return Effect.gen(function* () {
            const env = yield* AiEnvPort
            const usage = yield* AiUsageRepository
            const config = resolveAiConfig(envSourceOf(env))
            const since =
                query.since ?? new Date(Date.now() - USAGE_DEFAULT_WINDOW_MS)
            const rows = yield* usage.window(actorId, since, USAGE_WINDOW_CAP)
            return {
                totals: summarizeAiUsage(rows),
                recent: rows.slice(0, query.limit).map(toAiUsageEvent),
                bounded: rows.length >= USAGE_WINDOW_CAP,
                priced: priced(config),
                since: since.toISOString(),
                generatedAt: new Date().toISOString(),
            } satisfies AiUsage
        })
    }
}

export type AiServiceShape = AiServiceImpl

export class AiService extends Context.Service<AiService, AiServiceShape>()(
    'bff/AiService'
) {
    static readonly live = AiServiceImpl
}
