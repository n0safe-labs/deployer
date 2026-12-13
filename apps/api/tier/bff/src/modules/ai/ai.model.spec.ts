import { describe, expect, it } from 'vitest'

import type { AiRuntimeControlRow } from '@deployer/schema/global/platform/ai-runtime-control'
import type { AiSuggestionRow } from '@deployer/schema/global/platform/ai-suggestion'
import type { AiUsageEventRow } from '@deployer/schema/global/platform/ai-usage'

import { callableAiConfig, resolveAiConfig } from './ai.config'
import {
    composeAiStatus,
    inputKindOf,
    summarizeAiUsage,
    toAiControlView,
    toAiSuggestion,
} from './ai.model'

function suggestionRow(
    overrides: Partial<AiSuggestionRow> = {}
): AiSuggestionRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'incident_summary',
        inputKind: 'incident',
        inputRef: {
            incidentId: 'svc:1@1700000000000',
            questionHash: null,
        },
        inputHash: 'hash',
        actorId: 'user-1',
        provider: 'openai',
        model: 'gpt-test',
        status: 'succeeded',
        refusalCode: null,
        suggestion: 'Restart the service.',
        evidence: [
            { source: 'inbox', label: 'Incident header', text: 'state: open' },
        ],
        promptChars: 500,
        redactionCount: 2,
        truncated: false,
        promptHash: 'prompt-hash',
        promptTokens: 100,
        completionTokens: 20,
        latencyMs: 900,
        costUsd: 0.0006,
        createdAt: new Date('2026-12-13T10:00:00.000Z'),
        ...overrides,
    }
}

function usageRow(overrides: Partial<AiUsageEventRow> = {}): AiUsageEventRow {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        suggestionId: null,
        actorId: 'user-1',
        kind: 'incident_summary',
        provider: 'openai',
        model: 'gpt-test',
        inputTokens: 100,
        outputTokens: 20,
        costUsd: 0.0006,
        latencyMs: 900,
        outcome: 'succeeded',
        refusalCode: null,
        createdAt: new Date('2026-12-13T10:00:00.000Z'),
        ...overrides,
    }
}

describe('suggestion views', () => {
    it('maps the row without inventing a code or a text', () => {
        const view = toAiSuggestion(suggestionRow())
        expect(view.createdAt).toBe('2026-12-13T10:00:00.000Z')
        expect(view.inputRef.incidentId).toBe('svc:1@1700000000000')
        expect(view.inputRef.questionHash).toBeNull()
        expect(view.redactionCount).toBe(2)
        expect(view.truncated).toBe(false)
        expect(view.evidence).toHaveLength(1)
    })

    it('keeps a refusal textless', () => {
        const view = toAiSuggestion(
            suggestionRow({
                status: 'refused',
                refusalCode: 'ai_disabled',
                suggestion: null,
                promptChars: 0,
            })
        )
        expect(view.suggestion).toBeNull()
        expect(view.refusalCode).toBe('ai_disabled')
    })
})

describe('usage totals', () => {
    it('is zero for an empty window, because no request was made', () => {
        expect(summarizeAiUsage([])).toEqual({
            attempts: 0,
            succeeded: 0,
            refused: 0,
            failed: 0,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            unknownTokenAttempts: 0,
            unknownCostAttempts: 0,
        })
    })

    it('sums known rows and counts outcomes', () => {
        const totals = summarizeAiUsage([
            usageRow(),
            usageRow({
                id: '33333333-3333-4333-8333-333333333333',
                outcome: 'refused',
                inputTokens: 0,
                outputTokens: 0,
                costUsd: 0,
            }),
        ])
        expect(totals.attempts).toBe(2)
        expect(totals.succeeded).toBe(1)
        expect(totals.refused).toBe(1)
        expect(totals.inputTokens).toBe(100)
        expect(totals.outputTokens).toBe(20)
        expect(totals.costUsd).toBe(0.0006)
    })

    it('reports null totals when any attempt is unknown, plus the count', () => {
        const totals = summarizeAiUsage([
            usageRow(),
            usageRow({
                id: '44444444-4444-4444-8444-444444444444',
                inputTokens: null,
                outputTokens: null,
                costUsd: null,
            }),
        ])
        expect(totals.inputTokens).toBeNull()
        expect(totals.outputTokens).toBeNull()
        expect(totals.costUsd).toBeNull()
        expect(totals.unknownTokenAttempts).toBe(1)
        expect(totals.unknownCostAttempts).toBe(1)
    })
})

describe('the kill switch view', () => {
    const row: AiRuntimeControlRow = {
        id: 'global',
        enabled: false,
        reason: 'Provider incident',
        updatedBy: 'admin-1',
        updatedAt: new Date('2026-12-13T09:00:00.000Z'),
    }

    it('reads a missing row as the factory-enabled state', () => {
        const view = toAiControlView(null, false)
        expect(view).toEqual({
            enabled: true,
            storedEnabled: true,
            envDisabled: false,
            reason: null,
            updatedBy: null,
            updatedAt: null,
        })
    })

    it('cannot re-enable what the environment disabled', () => {
        const view = toAiControlView({ ...row, enabled: true }, true)
        expect(view.storedEnabled).toBe(true)
        expect(view.envDisabled).toBe(true)
        expect(view.enabled).toBe(false)
    })
})

describe('the status payload', () => {
    const values: Record<string, string> = {
        AI_PROVIDER: 'openai',
        AI_MODEL: 'gpt-test',
        AI_API_KEY: 'sk-must-not-appear',
    }
    const config = resolveAiConfig({
        get: (key) => values[key],
    })

    it('never carries the key', () => {
        const status = composeAiStatus({
            config,
            control: toAiControlView(null, false),
            callable: callableAiConfig(config),
            now: new Date('2026-12-13T12:00:00.000Z'),
        })
        expect(JSON.stringify(status)).not.toContain('sk-must-not-appear')
        expect(status.keyPresent).toBe(true)
        expect(status.canSuggest).toBe(true)
        expect(status.degradation).toEqual([])
    })

    it('names every reason it cannot suggest', () => {
        const status = composeAiStatus({
            config: { ...config, envDisabled: true },
            control: toAiControlView(
                {
                    id: 'global',
                    enabled: false,
                    reason: null,
                    updatedBy: 'admin-1',
                    updatedAt: new Date('2026-12-13T09:00:00.000Z'),
                },
                true
            ),
            callable: callableAiConfig(config),
            now: new Date('2026-12-13T12:00:00.000Z'),
        })
        expect(status.canSuggest).toBe(false)
        expect(status.degradation).toHaveLength(2)
        expect(status.degradation.join(' ')).toContain('AI_DISABLED=true')
        expect(status.degradation.join(' ')).toContain('admin-1')
    })
})

describe('input kinds', () => {
    it('derives the reference kind from the question', () => {
        expect(
            inputKindOf({ kind: 'incident_summary', incidentId: 'svc:1@1' })
        ).toBe('incident')
        expect(
            inputKindOf({
                kind: 'failure_explanation',
                releaseId: '11111111-1111-4111-8111-111111111111',
            })
        ).toBe('release')
        expect(
            inputKindOf({
                kind: 'failure_explanation',
                logExcerpt: 'boom',
            })
        ).toBe('logs')
        expect(
            inputKindOf({
                kind: 'runbook_step',
                releaseId: '11111111-1111-4111-8111-111111111111',
            })
        ).toBe('release')
    })
})
