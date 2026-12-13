import type {
    AiControlView,
    AiEvidence,
    AiStatus,
    AiSuggestion,
    AiSuggestionInputKind,
    AiSuggestInput,
    AiUsageEvent,
    AiUsageTotals,
} from '@deployer/bff-contracts/modules/ai'
import type { AiRuntimeControlRow } from '@deployer/schema/global/platform/ai-runtime-control'
import type { AiSuggestionRow } from '@deployer/schema/global/platform/ai-suggestion'
import type { AiUsageEventRow } from '@deployer/schema/global/platform/ai-usage'

import { hasAiPrice } from './ai.pricing'

import type { AiCallableConfig, AiRuntimeConfig } from './ai.config'

/**
 * Row → contract views and the pure status/summary arithmetic.
 *
 * ── WHY MAPPERS LIVE OUTSIDE THE SERVICE ───────────────────────────────────
 * A date→ISO conversion or a nullability default is the kind of line where a
 * timezone or a "0 instead of null" bug hides. Pure functions let the spec pin
 * those rules without a database, and the service stays about orchestration.
 */

/** The stored evidence is already sanitized; the contract shape is the same. */
function toEvidence(value: AiSuggestionRow['evidence']): AiEvidence[] | null {
    if (value === null) return null
    return value.map((block) => ({
        source: block.source,
        label: block.label,
        text: block.text,
    }))
}

export function toAiSuggestion(row: AiSuggestionRow): AiSuggestion {
    const ref = row.inputRef
    return {
        id: row.id,
        kind: row.kind,
        inputKind: row.inputKind,
        inputRef: {
            ...(ref.incidentId === undefined
                ? {}
                : { incidentId: ref.incidentId }),
            ...(ref.releaseId === undefined
                ? {}
                : { releaseId: ref.releaseId }),
            questionHash: ref.questionHash ?? null,
            ...(ref.logExcerptChars === undefined
                ? {}
                : { logExcerptChars: ref.logExcerptChars }),
            ...(ref.logExcerptHash === undefined
                ? {}
                : { logExcerptHash: ref.logExcerptHash }),
            ...(ref.logExcerptTruncated === undefined
                ? {}
                : { logExcerptTruncated: ref.logExcerptTruncated }),
        },
        inputHash: row.inputHash,
        provider: row.provider,
        model: row.model,
        status: row.status,
        refusalCode: row.refusalCode,
        suggestion: row.suggestion,
        evidence: toEvidence(row.evidence),
        promptChars: row.promptChars,
        redactionCount: row.redactionCount,
        truncated: row.truncated,
        promptHash: row.promptHash,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        latencyMs: row.latencyMs,
        costUsd: row.costUsd,
        createdAt: row.createdAt.toISOString(),
    }
}

export function toAiUsageEvent(row: AiUsageEventRow): AiUsageEvent {
    return {
        id: row.id,
        suggestionId: row.suggestionId,
        kind: row.kind,
        provider: row.provider,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        costUsd: row.costUsd,
        latencyMs: row.latencyMs,
        outcome: row.outcome,
        refusalCode: row.refusalCode,
        createdAt: row.createdAt.toISOString(),
    }
}

const roundCost = (value: number): number =>
    Math.round(value * 1_000_000) / 1_000_000

/**
 * Totals over a bounded window.
 *
 * A sum is null when ANY included attempt has an unknown value: pretending the
 * unknowns were zero would report a confident undercount. The unknown counts
 * are the honest companion ("unknown for 3 of 12"). An empty window is a real
 * zero, because no request means no tokens and no cost.
 */
export function summarizeAiUsage(
    rows: readonly AiUsageEventRow[]
): AiUsageTotals {
    const attempts = rows.length
    const succeeded = rows.filter((row) => row.outcome === 'succeeded').length
    const refused = rows.filter((row) => row.outcome === 'refused').length
    const failed = rows.filter((row) => row.outcome === 'failed').length
    const unknownTokenAttempts = rows.filter(
        (row) => row.inputTokens === null || row.outputTokens === null
    ).length
    const unknownCostAttempts = rows.filter(
        (row) => row.costUsd === null
    ).length

    const sumOrNull = (
        pick: (row: AiUsageEventRow) => number | null
    ): number | null => {
        if (attempts === 0) return 0
        const known = rows.filter((row) => pick(row) !== null)
        if (known.length !== attempts) return null
        return known.reduce((sum, row) => sum + (pick(row) ?? 0), 0)
    }

    const costSum =
        attempts === 0
            ? 0
            : unknownCostAttempts > 0
              ? null
              : roundCost(
                    rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0)
                )

    return {
        attempts,
        succeeded,
        refused,
        failed,
        inputTokens: sumOrNull((row) => row.inputTokens),
        outputTokens: sumOrNull((row) => row.outputTokens),
        costUsd: costSum,
        unknownTokenAttempts,
        unknownCostAttempts,
    }
}

/**
 * The effective switch: the row AND the environment, never the row alone.
 *
 * A missing row is the factory state (enabled). `AI_DISABLED=true` can only
 * subtract from that: a row saying enabled cannot override the deployment.
 */
export function toAiControlView(
    row: AiRuntimeControlRow | null,
    envDisabled: boolean
): AiControlView {
    const storedEnabled = row?.enabled ?? true
    return {
        enabled: storedEnabled && !envDisabled,
        storedEnabled,
        envDisabled,
        reason: row?.reason ?? null,
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt.toISOString() ?? null,
    }
}

export type AiStatusFacts = {
    readonly config: AiRuntimeConfig
    readonly control: AiControlView
    readonly callable: AiCallableConfig | null
    readonly now: Date
}

/** The status payload. The key never enters this function's arguments. */
export function composeAiStatus(facts: AiStatusFacts): AiStatus {
    const { config, control, callable } = facts
    const degradation: string[] = []
    if (callable === null) {
        degradation.push(
            'No AI provider is configured; the assistant answers nothing.'
        )
    }
    if (config.envDisabled) {
        degradation.push('AI_DISABLED=true is set on this deployment.')
    }
    if (!control.storedEnabled) {
        degradation.push(
            control.updatedBy === null
                ? 'The assistant is switched off on this platform.'
                : `The assistant was switched off by ${control.updatedBy}.`
        )
    }
    return {
        configured: callable !== null,
        provider: config.provider,
        model: config.model,
        baseUrl: config.baseUrl,
        keyPresent: config.apiKey !== null,
        timeoutMs: config.timeoutMs,
        maxOutputTokens: config.maxOutputTokens,
        pricing: {
            inputPer1mUsd: config.inputPer1mUsd,
            outputPer1mUsd: config.outputPer1mUsd,
        },
        control,
        canSuggest: callable !== null && control.enabled,
        degradation,
        problems: [...config.problems],
        generatedAt: facts.now.toISOString(),
    }
}

/** True when both prices are configured; the usage payload's `priced` fact. */
export function priced(config: AiRuntimeConfig): boolean {
    return hasAiPrice(config.inputPer1mUsd, config.outputPer1mUsd)
}

/** The stored input kind is derived from which reference the request used. */
export function inputKindOf(input: AiSuggestInput): AiSuggestionInputKind {
    if (input.kind === 'incident_summary') return 'incident'
    if (input.kind === 'failure_explanation') {
        return input.releaseId === undefined ? 'logs' : 'release'
    }
    return input.incidentId === undefined ? 'release' : 'incident'
}
